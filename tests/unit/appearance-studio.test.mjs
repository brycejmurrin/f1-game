import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

const source = fs.readFileSync(new URL("../../js/ui/appearance-studio.js", import.meta.url), "utf8").replace(/^const AppearanceStudio/m, "var AppearanceStudio");
const bodySource = fs.readFileSync(new URL("../../js/ui/appearance-studio-ui.js", import.meta.url), "utf8").replace(/^const AppearanceStudioBody/m, "var AppearanceStudioBody");
// Appearance adopts existing controls; mini-dom's default insertions omit
// detaching. These fixtures need the browser's single-parent DOM ownership.
function movingDom(document) {
  if (!document || !document.createElement) return;
  const wrapped = new WeakSet(), move = el => {
    if (!el || wrapped.has(el)) return el;
    wrapped.add(el);
    const append = el.appendChild, insert = el.insertBefore;
    el.appendChild = child => { if (child.parentNode) child.parentNode.removeChild(child); return append(child); };
    el.insertBefore = (child, before) => {
      if (child === before) return child;
      if (child.parentNode) child.parentNode.removeChild(child);
      return insert(child, before);
    };
    return el;
  };
  for (const el of [document.documentElement, document.body, document.head]) move(el);
  const get = document.getElementById, create = document.createElement;
  document.getElementById = id => move(get(id));
  document.createElement = tag => move(create(tag));
}
function load(initial = {}, durable = true, reduced = false, document, globals = {}, open = true) {
  movingDom(document);
  const values = structuredClone(initial), writes = [], owners = [];
  const store = { get: (k, d) => k in values ? values[k] : d, set: (k, v) => { values[k] = v; writes.push(k); return durable; },
    write: (k, v) => { values[k] = v; return { ok: true, durable, reason: durable ? null : "QuotaExceededError" }; } };
  const context = vm.createContext({ GameStore: { store }, Log: { info() {}, warn() {} }, setTimeout, clearTimeout,
    AppearanceOpts: { restore: (v) => owners.push(v) }, ScreenLooks: { normalize: (_id, v) => ({ ...v }), apply() {}, refresh() {} },
    window: { matchMedia: () => ({ matches: reduced }) }, document, ...globals });
  ensureM4(context);
  loadDom(context);   // Dom.paintPressed (#9550): dom.js loads long before the Studio
  vm.runInContext(bodySource, context, { filename: absSrc("js/ui/appearance-studio-ui.js") }); vm.runInContext(source, context, { filename: absSrc("js/ui/appearance-studio.js") });
  if (document && open) context.AppearanceStudio.initUI();
  // The preset table lives on the lazy body only (#12511): the eager stub never read it.
  return { studio: context.AppearanceStudio, body: context.AppearanceStudioBody, values, writes, owners };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test("game's Studio integration refreshes touch button size after profile apply, reset and Undo", () => {
  const dom = makeDom(), values = {};
  const input = dom.byId("pm-btnscale"), output = dom.byId("pm-btnscale-v");
  const store = { get: (key, fallback) => key in values ? values[key] : fallback,
    set: (key, value) => { values[key] = value; return true; }, raw: () => null, rawSet: () => true };
  // Run the real scale owner and the actual game attachment, rather than a
  // replacement hook that could accidentally fix the integration under test.
  const context = vm.createContext({ GameStore: { store }, document: { readyState: "loading", addEventListener() {},
    documentElement: dom.documentElement }, window: { matchMedia: () => ({ matches: false }) },
    Log: { info() {}, warn() {} }, setTimeout, clearTimeout, requestAnimationFrame: () => 1,
    SettingRow: { paint() {}, wire() {}, labels: values => values }, PerfGov: { setAutoRes() {} },
    G: {}, mirrorPass: { setMode() {} }, paintHudDetailsSummary() {}, syncMetricsOverlayCompact() {},
    uiExperience: { previewScene() {} }, scaleDeps: { $: id => id === "pm-btnscale" ? input : id === "pm-btnscale-v" ? output : null,
      els: {}, store, gfx: {} } });
  loadUiShape(context);
  vm.runInContext(fs.readFileSync(new URL("../../js/ui/scale.js", import.meta.url), "utf8"), context);
  vm.runInContext("const uiScale = UiScale.create(scaleDeps);", context);
  ensureM4(context);
  loadDom(context);   // Dom.paintPressed (#9550): dom.js loads long before the Studio
  vm.runInContext(bodySource, context, { filename: absSrc("js/ui/appearance-studio-ui.js") });
  ensureM4(context);
  vm.runInContext(source, context, { filename: absSrc("js/ui/appearance-studio.js") });
  const game = gameSource();
  const attachment = game.match(/AppearanceStudio\.attach\(\{[\s\S]*?\n\}\);/);
  assert.ok(attachment, "game must attach the Studio's live visual owners");
  vm.runInContext(attachment[0], context);
  const studio = context.AppearanceStudio;
  const setButtons = value => vm.runInContext(`uiScale.setScale("hudBtnScale", "--hud-btn-scale", ${value});`, context);
  const assertButtons = (stored, css, displayed) => {
    assert.equal(values.hudBtnScale, stored);
    assert.equal(dom.documentElement.style.getPropertyValue("--hud-btn-scale"), css);
    assert.equal(input.value, displayed);
  };
  setButtons(200); studio.saveProfile("Large pedals"); setButtons(100);
  studio.loadProfile("profile-1"); assertButtons(200, "2", "200");
  studio.reset(); assertButtons(null, "", "100");
  studio.undo(); assertButtons(200, "2", "200");
});

function loadWithControls(moving = false) {
  const dom = makeDom(), values = {};
  if (moving) movingDom(dom.document);
  const panel = dom.byId("pm-panel-appearance"), titleFold = dom.byId("pm-titlescreen"), titleBody = dom.byId("pm-titlescreen-body");
  titleFold.appendChild(dom.byId("pm-titlescreen-sum")); titleFold.appendChild(titleBody); panel.appendChild(titleFold);
  titleBody.appendChild(dom.byId("pm-replay-intro"));
  panel.appendChild(dom.byId("pm-pausemenu-body")); dom.byId("pm-pausemenu-sum"); dom.byId("pausemenu"); dom.byId("overlay");
  panel.appendChild(dom.byId("pm-contrast"));
  dom.body.setAttribute("data-shape", "wide");
  const get = dom.document.getElementById;
  dom.document.getElementById = id => dom.has(id) ? get(id) : null;
  const store = { get: (k, d) => k in values ? values[k] : d, set: (k, v) => { values[k] = v; return true; } };
  const context = vm.createContext({ document: dom.document, GameStore: { store }, Log: { info() {}, warn() {} },
    setTimeout, clearTimeout, MutationObserver: class { observe() {} }, innerWidth: 1000, innerHeight: 500 });
  context.window = context;
  ensureM4(context);   // settings-export binds M4.isObj at eval; its SPEC gives the pause rows their options (#7923 m19)
  for (const file of ["dom", "setting-row", "settings-export", "cvd-palette", "appearance-opts", "title-layout", "pause-opts"]) {   // manifest order: cvd-palette before appearance-opts (#7444)
    const code = fs.readFileSync(new URL("../../js/ui/" + file + ".js", import.meta.url), "utf8");
    vm.runInContext(code.replace(/^const\b/gm, "var"), context);
  }
  // Keep Studio's illustrative preview unmounted; the advanced controls above
  // use their real owners and real SettingRow selects.
  context.document = { readyState: "loading", addEventListener() {} };
  ensureM4(context);
  loadDom(context);   // Dom.paintPressed (#9550): dom.js loads long before the Studio
  vm.runInContext(bodySource, context, { filename: absSrc("js/ui/appearance-studio-ui.js") }); vm.runInContext(source, context, { filename: absSrc("js/ui/appearance-studio.js") }); context.document = dom.document;
  return { studio: context.AppearanceStudio, appearance: context.AppearanceOpts, dom, values, title: context.TitleLayout };
}

test("Screen layouts exposes the existing Home editor and retains persistence, focus and Home-only ownership", async () => {
  const { studio, title, dom, values } = loadWithControls(true);
  const panel = dom.byId("pm-panel-appearance"); panel.prepend = node => panel.insertBefore(node, panel.firstChild);
  for (const id of ["pmsettings", "tl-editor", "tl-done", "menu-buttons", "menu-brand"]) {
    const el = dom.document.createElement(id === "tl-done" ? "button" : "div"); el.id = id; dom.body.appendChild(el);
  }
  dom.byId("tl-editor").appendChild(dom.byId("tl-done"));
  const edit = dom.byId("pm-tl-edit"), fold = dom.byId("pm-titlescreen");
  studio.initUI();
  const menu = dom.byId("ap-menu-customization"), layouts = dom.byId("appearance-screen-layouts");
  assert.equal(edit.textContent, "Edit Home layout");
  assert.ok(edit.parentNode === layouts, "reuse the original launcher, including its focus and disabled-state owner");
  assert.ok(fold.parentNode === menu, "menu controls are outside the Advanced fold");
  assert.equal(dom.byId("appearance-profiles").hidden, true, "profile management starts in its own section");
  dom.byId("appearance-show-screen-layouts").click();
  assert.equal(layouts.hidden, false);
  assert.equal(dom.document.querySelectorAll("#pm-tl-edit").length, 1);
  edit.click();
  assert.equal(title.editing, true);
  assert.equal(panel.hidden, true);
  assert.equal(dom.byId("pmsettings").hidden, true);
  dom.byId("tl-size-up").click();
  assert.equal(title.current().btns.size, 105, "preview shows the draft");
  assert.equal(values.titleLayout, undefined, "the title draft waits for Apply");
  dom.byId("tl-done").click();
  assert.equal(values.titleLayout.wide.btns.size, 105, "Apply writes the existing landscape preference");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(title.editing, false);
  assert.equal(panel.hidden, false);
  assert.equal(dom.byId("pmsettings").hidden, false);
  assert.ok(dom.document.activeElement === edit, "Done returns focus to the visible Menu customization launcher");
  studio.saveProfile("My menu"); studio.reset();
  assert.equal(title.current().btns.size, 100);
  studio.loadProfile("profile-1"); assert.equal(title.current().btns.size, 105);
  studio.undo(); assert.equal(title.current().btns.size, 100);
  const x = dom.byId("pm-tl-btns-x"); x.value = "11";
  dom.dispatch(x, { type: "input", bubbles: true });
  dom.dispatch(x, { type: "change", bubbles: true });   // the thumb's release stores it (#4933)
  assert.equal(title.current().btns.x, 11);
  await new Promise(resolve => setTimeout(resolve, 360));
  assert.equal(studio.undo(), true, "the adopted fold still records owner input for Undo");
  assert.equal(title.current().btns.x, 0);
  dom.byId("overlay").hidden = true; title.build();
  assert.equal(edit.disabled, true, "main-menu editing is unavailable during a race");
  assert.equal(title.enter(), false);
  assert.equal(panel.hidden, false, "a rejected entry preserves Settings");
  studio.initUI(); assert.equal(dom.document.querySelectorAll("#pm-tl-edit").length, 1, "reopening does not duplicate controls");
});

test("Colour Vision profiles, reset and Undo update the actual owner, palette and select; screen scope retains the global choice", () => {
  const { studio, appearance, dom, values } = loadWithControls();
  const assertMode = mode => {
    assert.equal(values.cvdMode, mode);
    assert.equal(studio.snapshot().cvdMode, mode);
    assert.equal(appearance.cvdMode(), mode);
    assert.equal(dom.byId("pm-cvd-sel").value, mode);
    assert.equal(dom.documentElement.dataset.cvd, mode === "off" ? undefined : mode);
  };
  for (const [mode] of appearance.CVD_MODES) {
    appearance.setCvdMode(mode); studio.saveProfile(mode);
  }
  assert.equal(studio.profiles().length, 4);
  appearance.setCvdMode("protan");
  studio.loadProfile("profile-2"); assertMode("deutan");
  studio.undo(); assertMode("protan");
  studio.loadProfile("profile-4"); assertMode("tritan");
  studio.reset("global"); assertMode("off");
  studio.undo(); assertMode("tritan");
  studio.applyPreset("classic", "screen"); assertMode("tritan");
  studio.reset("screen"); assertMode("tritan");
  for (const invalid of ["unknown", {}, 1, null]) assert.equal(studio.normalizeSnapshot({ cvdMode: invalid }).cvdMode, "off");
  studio.applySnapshot({ ...studio.snapshot(), cvdMode: "unknown" }); assertMode("off");
  studio.undo(); assertMode("tritan");
});

test("a Home profile restores medium drawing and wash strengths", () => {
  const { studio, values } = load({ titleArt: "medium", menuWash: "medium" });
  studio.saveProfile("Medium");
  studio.reset("screen");
  assert.equal(values.titleArt, "on");
  assert.equal(values.menuWash, "full");
  studio.loadProfile("profile-1", "screen");
  assert.equal(values.titleArt, "medium");
  assert.equal(values.menuWash, "medium");
});

test("title button style follows Home profiles and undo across a screen reset", () => {
  const { studio, values } = load({ titleButtonStyle: "flat" });
  studio.saveProfile("Flat");
  studio.reset("screen"); assert.equal(values.titleButtonStyle, "auto");
  studio.undo(); assert.equal(values.titleButtonStyle, "flat");
  studio.applySnapshot({ ...studio.snapshot(), titleButtonStyle: "racing" });
  studio.applyPreset("broadcast"); assert.equal(values.titleButtonStyle, "racing");
  studio.loadProfile("profile-1", "screen"); assert.equal(values.titleButtonStyle, "flat");
  assert.equal(studio.normalizeSnapshot({}).titleButtonStyle, "auto");
  assert.equal(studio.normalizeSnapshot({ titleButtonStyle: "unknown" }).titleButtonStyle, "auto");
});

test("profile restore, Undo and reset repaint mounted title and pause controls without duplicating them", () => {
  const { studio, dom } = loadWithControls();
  const snapshot = studio.snapshot(); snapshot.titleLayout = { btns: { x: 18, size: 130 }, layout: "stack", side: "swap" };
  snapshot.pauseLayout = "sidebar"; snapshot.pauseSide = "right"; snapshot.pauseDim = "off";
  studio.applySnapshot(snapshot); studio.saveProfile("Custom layout");
  const titleCount = dom.byId("pm-titlescreen-body").children.length, pauseCount = dom.byId("pm-pausemenu-body").children.length;
  const assertControls = custom => {
    assert.equal(dom.byId("pm-tl-btns-x").value, custom ? "18" : "0");
    assert.equal(dom.byId("pm-tl-btns-size").value, custom ? "130" : "100");
    assert.equal(dom.byId("pm-tl-layout-sel").value, custom ? "stack" : "grid");
    assert.equal(dom.byId("pm-tl-side-sel").value, custom ? "swap" : "auto");
    assert.equal(dom.byId("pm-titlelayout-sum").textContent, "TITLE LAYOUT · " + (custom ? "CUSTOM" : "SHIPPED"));
    assert.equal(dom.byId("pm-titlescreen-sum").textContent, "TITLE SCREEN · " + (custom ? "CUSTOM" : "SHIPPED"));
    assert.equal(dom.byId("pm-pauselayout-sel").value, custom ? "sidebar" : "grid");
    assert.equal(dom.byId("pm-pauseside-sel").value, custom ? "right" : "centre");
    assert.equal(dom.byId("pm-pausedim-sel").value, custom ? "off" : "full");
    assert.equal(dom.documentElement.dataset.titleBtns, custom ? "stack" : undefined);
    assert.equal(dom.documentElement.dataset.pauseLayout, custom ? "sidebar" : undefined);
    assert.equal(dom.byId("pm-titlescreen-body").children.length, titleCount);
    assert.equal(dom.byId("pm-pausemenu-body").children.length, pauseCount);
  };
  assertControls(true);
  studio.reset("global"); assertControls(false);
  studio.loadProfile("profile-1"); assertControls(true);
  studio.undo(); assertControls(false);
  studio.undo(); assertControls(true);
  studio.applyPreset("classic"); assertControls(true);   // a cosmetic preset never moves the menu layouts (#5058)
});

test("Appearance waits for entry before mounting even when the body was already loaded", () => {
  for (const readyState of ["complete", "interactive", "loading"]) {
    const lookedUp = [];
    const { studio } = load({}, true, false, { readyState, getElementById(id) { lookedUp.push(id); return null; } }, {}, false);
    assert.deepEqual(lookedUp, []);
    studio.initUI();
    assert.deepEqual(lookedUp, ["pm-panel-appearance"]);
  }
});

test("visual profiles and coordinated presets preserve driving, career, confirmation and budgets", () => {
  const unrelated = { steering: "pro", pace: 7, driverCareer: { round: 8 }, unlimitedBudget: false, pauseConfirm: "off", raceSettings: { laps: 24 } };
  const { studio, values, writes } = load(unrelated);
  studio.applyPreset("broadcast");
  for (const [key, value] of Object.entries(unrelated)) assert.deepEqual(values[key], value);
  assert.equal(values.hudProfile, "broadcast"); assert.equal(values.menuAccent, "cyan"); assert.equal(values.homeScene, "night");
  assert.ok(writes.every((key) => studio.VISUAL_KEYS.includes(key)));
  studio.saveProfile("Race night"); values.steering = "rookie"; studio.loadProfile("profile-1");
  assert.equal(values.steering, "rookie"); assert.equal(values.pauseConfirm, "off");
});

test("Endurance and Drafting coordinate theme and menu accent without changing the cockpit or session", () => {
  for (const [id, accent] of [["endurance", "amber"], ["drafting", "cyan"]]) {
    const { studio, values, writes, owners } = load({ uiTheme: "system", menuAccent: "violet",
      hudAccent: "team", hudProfile: "broadcast", homeScene: "photo", uiContrast: "high", cvdMode: "deutan" });
    assert.equal(studio.applyPreset(id, "screen"), false);
    assert.deepEqual(writes, []);
    assert.equal(studio.applyPreset(id, "global"), true);
    assert.deepEqual(writes.sort(), ["menuAccent", "uiTheme"]);
    assert.equal(owners.at(-1).uiTheme, id);
    assert.equal(owners.at(-1).menuAccent, accent);
    assert.equal(owners.at(-1).uiContrast, "high");
    assert.equal(values.hudAccent, "team");
    assert.equal(studio.undo(), true);
    assert.equal(values.uiTheme, "system");
    assert.equal(values.menuAccent, "violet");
  }
});

test("hostile visual snapshots are clamped, normalized and stripped of unrelated keys", () => {
  const { studio } = load();
  const clean = studio.normalizeSnapshot({ uiTheme: {}, menuAccentHex: "javascript:alert(1)", hudScale: Infinity, uiScale: 999, hudBtnScale: -40,
    hudBtnOpacity: 0, motion: "wobble", steering: "pro", __proto__: { unlimitedBudget: true } });
  assert.equal(clean.uiTheme, "dark"); assert.equal(clean.menuAccentHex, "#e10600"); assert.equal(clean.uiScale, 200);
  assert.equal(clean.hudScale, null); assert.equal(clean.hudBtnScale, 40); assert.equal(clean.hudBtnOpacity, 20);
  assert.equal(clean.motion, null); assert.equal(clean.steering, undefined); assert.equal(clean.unlimitedBudget, undefined);
});

test("Undo restores the last visual batch; current-screen preset preserves other views", () => {
  const { studio, values } = load({ uiTheme: "light", hudProfile: "minimal", homeScene: "garage" });
  const before = plain(studio.snapshot()); studio.applyPreset("broadcast"); assert.equal(values.uiTheme, "dark");
  assert.equal(studio.undo(), true); assert.deepEqual(plain(studio.snapshot()), before); assert.equal(studio.undo(), false);
  studio.applyPreset("classic", "screen"); assert.equal(values.homeScene, "static");
  assert.equal(values.uiTheme, "light"); assert.equal(values.hudProfile, "minimal");
  // Screen-scope RESET restores the shipped home scene (static).
  studio.reset("screen"); assert.equal(values.homeScene, "static"); assert.equal(values.uiTheme, "light");
});

test("Screen profile scope covers pause layout keys and HUD style (#4920)", () => {
  assert.equal(studioForScope().includes("hudProfile"), true, "FOCUS / BROADCAST set the HUD style the HUD preview heading shows");
  const { studio, body, values } = load({ pauseLayout: "sidebar", pauseSide: "left", pauseDim: "off", hudProfile: "standard", uiTheme: "light" });
  studio.applyPreset("focus", "screen");           // previewPage is "home": the HUD keys stay
  assert.equal(values.hudProfile, "standard");
  // Boot the Studio with the explicit profile target already picked.
  const on = (page, initial) => {
    const v = structuredClone(initial), store = { get: (k, d) => k in v ? v[k] : d, set: (k, x) => { v[k] = x; return true; } };
    const ctx = vm.createContext({ GameStore: { store }, Log: { info() {}, warn() {} }, setTimeout, clearTimeout,
      AppearanceOpts: { restore() {} }, ScreenLooks: { normalize: (_id, x) => ({ ...x }), apply() {}, refresh() {} }, window: { matchMedia: () => ({ matches: false }) } });
    ensureM4(ctx);
    loadDom(ctx);   // Dom.paintPressed (#9550): dom.js loads long before the Studio
    vm.runInContext(bodySource.replace('profileTarget = "home"', 'profileTarget = "' + page + '"'), ctx, { filename: absSrc("js/ui/appearance-studio-ui.js") });
    ensureM4(ctx);
    vm.runInContext(source, ctx, { filename: absSrc("js/ui/appearance-studio.js") });
    return { s: ctx.AppearanceStudio, v };
  };
  const pause = on("pause", { pauseLayout: "sidebar", pauseSide: "left", pauseDim: "off", uiTheme: "light" });
  pause.s.reset("screen");
  assert.deepEqual([pause.v.pauseLayout, pause.v.pauseSide, pause.v.pauseDim], ["grid", "centre", "full"], "RESET SCOPE resets the pause menu");
  assert.equal(pause.v.uiTheme, "light");
  const hud = on("hud", { hudProfile: "standard", menuAccent: "lime" });
  hud.s.applyPreset("focus", "screen");
  assert.equal(hud.v.hudProfile, "minimal", "FOCUS applied to HUD changes the HUD style");
  assert.equal(hud.v.menuAccent, "lime");
  hud.s.applyPreset("broadcast", "screen");
  assert.equal(hud.v.hudProfile, "broadcast");
  // Every key a preset sets is either device-wide or owned by one screen.
  const DEVICE_WIDE = new Set(["uiTheme", "menuAccent", "menuAccentHex", "textSize", "uiContrast", "cvdMode", "speedUnits", "menuHelp", "motion", "uiScale"]);
  const owned = new Set(Object.values(studio.SCREEN_KEYS).flat());
  for (const p of body.PRESETS) for (const k of Object.keys(p.values)) {
    assert.ok(owned.has(k) || DEVICE_WIDE.has(k), p.id + " sets " + k + ", which no THIS SCREEN scope owns");
  }
  for (const k of ["pauseLayout", "pauseSide", "pauseDim", "pauseMenu", "lookPause"]) assert.ok(studio.SCREEN_KEYS.pause.includes(k), "pause scope owns " + k);
  assert.equal(values.uiTheme, "light");
});

test("#16041: the theme in use is read from the saved look, and the preview starts from the device in hand", () => {
  const marked = h => h.nodes.filter(n => n.dataset.preset && n.getAttribute("aria-pressed") === "true").map(n => n.dataset.preset);
  const h = loadStudioRenderCounts();
  for (const id of ["classic", "paddock", "broadcast", "focus", "sunlight", "endurance", "drafting"]) {
    h.studio.applyPreset(id);
    assert.deepEqual(marked(h), [id]);
    const again = loadStudioRenderCounts(plain(h.values));
    assert.deepEqual(marked(again), [id], id + " is still marked after a reload");
  }
  h.studio.applyPreset("broadcast"); h.studio.setHomeCamera("rear");
  assert.deepEqual(marked(h), [], "a changed look is no preset");
  h.studio.undo();
  assert.deepEqual(marked(h), ["broadcast"], "Undo back to a preset marks it again");
  const shape = x => x.nodes.filter(n => ["Desktop", "Phone"].includes(n.textContent) && n.getAttribute("aria-pressed") === "true").map(n => n.textContent);
  assert.deepEqual(shape(loadStudioRenderCounts({}, { desktop: true })), ["Desktop"]);
  assert.deepEqual(shape(loadStudioRenderCounts({}, { desktop: false })), ["Phone"]);
});

test("every ScreenLooks page has a screen scope and a preview entry", () => {
  const { studio, dom } = loadStudioRenderCounts();
  const keys = id => Array.from(studio.SCREEN_KEYS[id]);
  assert.deepEqual(keys("pause"), ["lookPause", "pauseLayout", "pauseSide", "pauseDim", "pauseMenu"]);
  assert.deepEqual(keys("datahub"), ["lookDatahub"]);
  assert.deepEqual(keys("select"), ["lookSelect"]);
  assert.deepEqual(keys("race"), ["lookRace"]);
  assert.deepEqual(keys("career"), ["lookCareer"]);
  assert.deepEqual(keys("garage"), ["lookGarage"]);
  assert.deepEqual(keys("popups"), ["lookPopups"]);
  const panel = dom.byId("appearance-studio");
  for (const [page, label] of Object.entries({ pause: "PAUSE", datahub: "DATA HUB", select: "TRACK SELECTOR",
    career: "CAREER", race: "RACE SETUP", garage: "GARAGE", hud: "HUD", popups: "POPUP" })) {
    const button = panel.querySelectorAll("button").find(el => el.textContent === label);
    assert.ok(button, label + " preview entry");
    button.click();
    assert.equal(button.getAttribute("aria-pressed"), "true");
    assert.equal(panel.querySelector('[aria-label="Illustrative appearance preview"]').dataset.screen, page);
  }
});

function studioForScope() {
  return load({ hudProfile: "minimal" }).studio.SCREEN_KEYS.hud;
}

test("Named profiles can be updated and deleted without changing the live visual state", () => {
  const { studio, values } = load(); studio.saveProfile("Desktop paddock"); studio.applyPreset("sunlight");
  studio.saveProfile("Sunlight desktop", "profile-1"); assert.equal(studio.profiles().length, 1);
  assert.equal(studio.profiles()[0].name, "Sunlight desktop"); assert.equal(studio.profiles()[0].values.uiTheme, "light");
  const before = plain(studio.snapshot()); assert.equal(studio.deleteProfile("profile-1"), true);
  assert.deepEqual(plain(studio.snapshot()), before); assert.equal(values.appearanceProfiles.length, 0);
  assert.equal(studio.saveProfile("   ").ok, false);
});

test("Storage durability failures remain explicit while current-session profiles work", () => {
  const { studio } = load({}, false); const result = studio.saveProfile("Private session");
  assert.equal(result.ok, true); assert.equal(result.durable, false); assert.equal(studio.profiles().length, 1);
  assert.equal(studio.applySnapshot({ uiTheme: "light" }).durable, false);
});

test("Profile boundary rejects duplicates and bad ids and enforces the saved-profile limit", () => {
  const { studio } = load({ appearanceProfiles: [{ id: "safe", name: " Safe ", values: { steering: "pro", uiTheme: "light" } },
    { id: "safe", name: "Duplicate" }, { id: "<script>", name: "Bad" }, { id: "empty", name: " " }] });
  assert.equal(studio.profiles().length, 1); assert.equal(studio.profiles()[0].name, "Safe"); assert.equal(studio.profiles()[0].values.steering, undefined);
  for (let i = 0; i < 11; i++) studio.saveProfile("Profile " + i);
  assert.equal(studio.profiles().length, 12); assert.equal(studio.saveProfile("Overflow").reason, "limit");
});

test("normalizeProfiles: the stub and the body clean saved looks the same way (#14406)", () => {
  const dock = vm.runInNewContext(fs.readFileSync(absSrc("js/ui/dock-layout.js"), "utf8") + "\nDockLayout", {}, { filename: absSrc("js/ui/dock-layout.js") });
  const { studio, body } = load({}, true, false, undefined, { HudLayout: { migrate: v => ({ standard: v.standard }), apply() {} },
    DockLayout: dock, SettingsExport: { normalizePlacement: v => v } });
  const LAYOUT = ["hudLayout", "dockLayout", "hudBtnShape", "screenPlacement"];
  const row = (id, extra = {}) => ({ id, name: id, values: {}, ...extra });
  for (const [who, clean] of [["stub", studio.normalizeProfiles], ["body", body.normalizeProfiles]]) {
    const ids = raw => plain(clean(raw)).map(p => p.id);
    assert.deepEqual(plain(clean({ id: "a" })), [], who + ": not a list");
    assert.deepEqual(plain(clean([row("a", { name: "First" }), row("a", { name: "Second" }), row("b")])).map(p => p.name), ["First", "b"], who + ": the first of a duplicate id wins");
    assert.deepEqual(ids([row("<script>"), row(""), row("x".repeat(65)), row(7), null, row("ok-1")]), ["ok-1"], who + ": bad ids dropped");
    assert.deepEqual(plain(clean([row("a", { name: "  " + "n".repeat(50) }), row("b", { name: " " })])).map(p => p.name), ["n".repeat(40)], who + ": name trimmed, cut to 40, blank dropped");
    const many = Array.from({ length: 14 }, (_, i) => row("p" + i));
    assert.deepEqual(ids(many), many.slice(0, 12).map(p => p.id), who + ": first 12 only");
    const [bare, noValues, full] = clean([row("bare", { values: { uiTheme: "light", steering: "pro" } }), { id: "none", name: "None" },
      row("full", { values: { hudLayout: null, dockLayout: null, hudBtnShape: "square", screenPlacement: null } })]);
    assert.equal(bare.values.uiTheme, "light"); assert.equal("steering" in bare.values, false);
    for (const k of LAYOUT) {
      assert.equal(k in bare.values, false, who + ": " + k + " absent from the saved look stays absent");
      assert.equal(k in noValues.values, false, who + ": " + k + " with no values at all");
      assert.equal(k in full.values, true, who + ": " + k + " present in the saved look is kept");
    }
    assert.equal(full.values.hudBtnShape, "square");
  }
});

test("Scene events and independent background motion respect OS reduce and unsubscribe", () => {
  const { studio } = load({}, true, true); assert.deepEqual(plain(studio.scene()), { mode: "static", motion: "ambient" });
  const changes = []; const stop = studio.onSceneChange((v) => changes.push(plain(v)));
  studio.setScene("night", "ambient"); assert.deepEqual(plain(studio.scene()), { mode: "night", motion: "ambient" });
  assert.equal(studio.effectiveSceneMotion(), "still"); assert.equal(changes.length, 1); stop(); studio.setScene("studio", "still"); assert.equal(changes.length, 1);
});

test("Home scene motion follows TitleFx OFF over an OS reduce preference (#15029)", () => {
  const { studio } = load({}, true, true, undefined, { TitleFx: { mode: () => "on", apply() {}, wireRows() {} } });
  studio.setScene("night", "ambient");
  assert.equal(studio.effectiveSceneMotion(), "ambient");
});

test("Apply calls the live owner hook with sanitized snapshots", () => {
  const { studio, owners } = load(); const received = []; studio.attach({ applyVisuals: (v) => received.push(plain(v)) }); studio.applyPreset("paddock");
  assert.equal(received.at(-1).menuAccent, "team"); assert.equal(received.at(-1).homeScene, "garage"); assert.ok(owners.length);
});

test("A failed preview owner cannot prevent persistence, undo or profile restoration", () => {
  const { studio, values } = load({ uiTheme: "light" });
  studio.attach({ applyVisuals() { throw new Error("renderer temporarily unavailable"); } });
  assert.equal(studio.applyPreset("broadcast"), true); assert.equal(values.uiTheme, "dark");
  assert.equal(studio.undo(), true); assert.equal(values.uiTheme, "light");
});

test("Unrelated visual edits do not restart the Home scene", () => {
  const { studio } = load(); const changes = []; studio.onSceneChange((v) => changes.push(plain(v)));
  studio.setScene("garage", "still"); assert.equal(changes.length, 1);
  const next = studio.snapshot(); next.uiTheme = "light"; studio.applySnapshot(next);
  assert.equal(changes.length, 1); studio.setScene("night", "still"); assert.equal(changes.length, 2);
});

test("Home camera defaults and hostile saved choices normalize without expanding scene payload", () => {
  const fresh = load().studio;
  assert.equal(fresh.homeCamera(), "side"); assert.equal(fresh.snapshot().homeCamera, "side");
  const { studio, values } = load({ homeScene: "unknown", homeCamera: "driver" });
  assert.equal(studio.homeCamera(), "side"); assert.deepEqual(plain(studio.scene()), { mode: "static", motion: "ambient" });
  const changes = []; studio.onSceneChange((value) => changes.push(plain(value)));
  studio.setScene("garage", "still"); studio.setHomeCamera("front");
  assert.equal(values.homeCamera, "front"); assert.equal(studio.homeCamera(), "front"); assert.equal(changes.length, 2);
  assert.deepEqual(changes.at(-1), { mode: "garage", motion: "still" });
  studio.setHomeCamera("front"); assert.equal(changes.length, 2);
  studio.setHomeCamera("bad"); assert.equal(values.homeCamera, "side"); assert.equal(changes.length, 3);
});

test("Circuit, pit lane and mixed environments persist through named visual profiles", () => {
  const { studio, values } = load({ steering: "pro" });
  for (const mode of ["auto", "track", "pitlane"]) {
    studio.setScene(mode, "ambient"); studio.setHomeCamera("side");
    assert.deepEqual(plain(studio.scene()), { mode, motion: "ambient" });
    studio.saveProfile(mode);
  }
  studio.setScene("garage", "still"); studio.setHomeCamera("rear");
  for (let i = 0; i < 3; i++) {
    assert.equal(studio.loadProfile("profile-" + (i + 1)), true);
    assert.equal(studio.scene().mode, ["auto", "track", "pitlane"][i]); assert.equal(studio.homeCamera(), "side");
    assert.equal(values.steering, "pro");
  }
});

test("Home scoped reset includes camera and environment while undo preserves other screens", () => {
  const { studio, values } = load({ homeScene: "pitlane", homeCamera: "rear", backgroundMotion: "still", hudProfile: "broadcast", uiTheme: "light", raceSettings: { laps: 18 } });
  const before = plain(studio.snapshot()); studio.reset("screen");
  assert.equal(studio.homeCamera(), "side"); assert.deepEqual(plain(studio.scene()), { mode: "static", motion: "ambient" });
  assert.equal(values.hudProfile, "broadcast"); assert.equal(values.uiTheme, "light"); assert.deepEqual(values.raceSettings, { laps: 18 });
  assert.equal(studio.undo(), true); assert.deepEqual(plain(studio.snapshot()), before);
  studio.applyPreset("classic", "screen"); assert.equal(studio.scene().mode, "static"); assert.equal(studio.homeCamera(), "side");
  assert.equal(values.hudProfile, "broadcast"); assert.equal(values.uiTheme, "light");
});

test("profile apply, reset and Undo disclose session-only restoration when storage is unavailable", () => {
  const dom = makeDom(), panel = dom.byId("pm-panel-appearance"); panel.prepend = node => panel.insertBefore(node, panel.firstChild);
  const { studio } = load({}, false, false, dom.document);
  const descendants = node => [node, ...node.children.flatMap(descendants)];
  const status = descendants(dom.byId("appearance-studio")).find(node => node.dataset.as === "status");
  studio.saveProfile("Night"); studio.applyPreset("sunlight"); studio.loadProfile("profile-1");
  assert.equal(status.textContent, "Night applied to all visual settings for this session; browser storage is unavailable.");
  studio.applyPreset("sunlight"); // reset needs something to change: unchanged keys are no longer rewritten
  studio.reset(); assert.equal(status.textContent, "All visual settings reset for this session; browser storage is unavailable. Undo restores your previous choices.");
  studio.undo(); assert.equal(status.textContent, "Previous visual settings restored for this session; browser storage is unavailable.");
});

test("Studio previews independent HUD accent and contrast precedence", () => {
  const dom = makeDom(), panel = dom.byId("pm-panel-appearance"); panel.prepend = node => panel.insertBefore(node, panel.firstChild);
  // Pin uiContrast off so panel opacity is visible; shipped default is high (solid).
  const { studio } = load({ uiScale: 109.25, hudPanelOpacity: 20, uiContrast: "off" }, true, false, dom.document,
    { getComputedStyle: () => ({ getPropertyValue: key => key === "--accent" ? "#00a3e0" : "" }) });
  const descendants = node => [node, ...node.children.flatMap(descendants)];
  const nodes = descendants(dom.byId("appearance-studio"));
  const preview = nodes.find(node => node.dataset.as === "preview");
  assert.equal(preview.style.getPropertyValue("--preview-hud-accent"), "#00a3e0");
  assert.equal(preview.style.getPropertyValue("--preview-panel-opacity"), "0.2");
  studio.applySnapshot({ ...studio.snapshot(), uiContrast: "high" });
  assert.equal(preview.style.getPropertyValue("--preview-panel-opacity"), "1");
});

test("Opening Appearance marks the panel busy and defers scene preview off the click stack", () => {
  const dom = makeDom();
  const panel = dom.byId("pm-panel-appearance");
  const settings = dom.byId("pmsettings");
  panel.hidden = true; settings.hidden = false;
  panel.prepend = (node) => panel.insertBefore(node, panel.firstChild);
  const observers = [];
  const rafQueue = [];
  const sceneHits = [];
  const context = vm.createContext({
    document: dom.document, GameStore: { store: { get: (_k, d) => d, set: () => true } },
    Log: { info() {}, warn() {} }, setTimeout, clearTimeout,
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; this.targets = []; observers.push(this); }
      observe(t) { this.targets.push(t); }
    },
    ScreenLooks: { endPeek() {}, normalize: (_id, v) => v, apply() {}, refresh() {} },
    matchMedia: () => ({ matches: false }),
    innerWidth: 1000, innerHeight: 500,
  });
  context.window = context;
  ensureM4(context);
  loadDom(context);   // Dom.paintPressed (#9550): dom.js loads long before the Studio
  vm.runInContext(bodySource, context, { filename: absSrc("js/ui/appearance-studio-ui.js") }); vm.runInContext(source, context, { filename: absSrc("js/ui/appearance-studio.js") });
  context.AppearanceStudio.initUI();
  context.AppearanceStudio.attach({ previewScene: (s) => sceneHits.push(plain(s)) });
  sceneHits.length = 0; // attach() refreshes the live Home scene once; this test is about OPEN
  // The other observer is the PORTRAIT & LANDSCAPE watch on body[data-shape] (#4529).
  const watching = observers.filter((o) => o.targets.includes(panel));
  assert.equal(watching.length, 1, "studio watches the appearance panel");
  assert.equal(observers.filter((o) => o.targets.includes(dom.document.body)).length, 1, "one orientation watch");
  panel.hidden = false;
  watching[0].cb([{ attributeName: "hidden" }]);
  assert.equal(panel.getAttribute("aria-busy"), "true");
  assert.equal(sceneHits.length, 0, "preview must not run on the same turn as the open click");
  assert.ok(rafQueue.length >= 1);
  const first = rafQueue.splice(0, rafQueue.length);
  for (const fn of first) fn();
  assert.ok(rafQueue.length >= 1, "second frame schedules the real open work");
  const second = rafQueue.splice(0, rafQueue.length);
  for (const fn of second) fn();
  assert.equal(panel.getAttribute("aria-busy"), null);
  assert.ok(sceneHits.length >= 1, "garage preview runs after the sheet has a frame");
});

test("closing Appearance cancels a pending store debounce so sceneChanged cannot fire after hide", () => {
  const dom = makeDom();
  const panel = dom.byId("pm-panel-appearance");
  const settings = dom.byId("pmsettings");
  panel.hidden = false; settings.hidden = false;
  panel.prepend = (node) => panel.insertBefore(node, panel.firstChild);
  const observers = [];
  const timers = [];
  const sceneHits = [];
  const subs = [];
  const store = {
    get: (_k, d) => d, set: () => true,
    subscribe(fn) { subs.push(fn); },
  };
  const context = vm.createContext({
    document: dom.document, GameStore: { store },
    Log: { info() {}, warn() {} },
    setTimeout(fn, ms) { timers.push({ fn, ms, dead: false }); return timers.length; },
    clearTimeout(id) { if (timers[id - 1]) { timers[id - 1].dead = true; timers[id - 1].fn = null; } },
    requestAnimationFrame: (fn) => { fn(); return 1; },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; this.targets = []; observers.push(this); }
      observe(t) { this.targets.push(t); }
    },
    ScreenLooks: { endPeek() {}, normalize: (_id, v) => v, apply() {}, refresh() {} },
    matchMedia: () => ({ matches: false }),
    innerWidth: 1000, innerHeight: 500,
  });
  context.window = context;
  // Force initUI now (document complete) so the MutationObserver and store.subscribe wire.
  Object.defineProperty(dom.document, "readyState", { value: "complete" });
  ensureM4(context);
  loadDom(context);   // Dom.paintPressed (#9550): dom.js loads long before the Studio
  vm.runInContext(bodySource, context, { filename: absSrc("js/ui/appearance-studio-ui.js") });
  ensureM4(context);
  vm.runInContext(source, context, { filename: absSrc("js/ui/appearance-studio.js") });
  context.AppearanceStudio.initUI();
  context.AppearanceStudio.attach({ previewScene: (s) => sceneHits.push(plain(s)) });
  assert.ok(subs.length >= 1 && observers.length >= 1);
  sceneHits.length = 0;
  // A live visual key change schedules the 80 ms debounce that calls sceneChanged.
  for (const fn of subs) fn({ key: "homeScene" });
  assert.equal(timers.filter((t) => t.fn && t.ms === 80).length, 1, "store change armed the debounce");
  panel.hidden = true;
  // The panel's own observer (the #4529 orientation watch on body is another).
  observers.find((o) => o.targets.includes(panel)).cb([{ attributeName: "hidden" }]);
  assert.ok(timers.every((t) => !t.fn || t.dead), "hide clearTimeouts the pending debounce");
  for (const t of timers) if (t.fn) t.fn();
  assert.equal(sceneHits.length, 0, "no preview after Appearance closed");
});

test("M2: Studio edits never pin motion:'on' and write only the keys that changed", () => {
  const { studio, values, writes } = load();
  studio.setScene("garage");
  assert.equal(studio.snapshot().motion, null);
  assert.ok(!("motion" in values), "an unset motion stays unset (touch auto comfort keeps working)");
  assert.deepEqual(writes, ["homeScene"], "unchanged keys are not frozen at today's value");
  writes.length = 0; studio.applyPreset("classic"); studio.reset();
  assert.ok(!writes.includes("motion"));
  // An explicit reduce is still honoured, and RESET/null removes the key rather than writing "on".
  studio.applySnapshot({ ...studio.snapshot(), motion: "reduce" }); assert.equal(values.motion, "reduce");
  studio.reset(); assert.equal(values.motion, undefined);
  studio.undo(); assert.equal(values.motion, "reduce");
});


test("one home (#2846): the Studio builds no second copy and jumps to HUD and motion homes", () => {
  const dom = makeDom(), panel = dom.byId("pm-panel-appearance"); panel.prepend = node => panel.insertBefore(node, panel.firstChild);
  load({}, true, true, dom.document);
  const descendants = el => [el, ...el.children.flatMap(descendants)];
  const all = descendants(dom.byId("appearance-studio"));
  assert.equal(all.filter(el => el.type === "range" || el.type === "color").length, 0, "no studio-owned size sliders or colour pickers");
  for (const key of ["uiTheme", "menuAccent", "textSize", "uiScale", "uiContrast", "motion", "hudProfile", "hudAccent", "hudScale", "hudMetricsLayout"])
    assert.ok(!all.some(el => el.id === "as-" + key), "no studio row for " + key);
  const jumps = all.filter(el => el.dataset.settingsJump).map(el => el.dataset.settingsJump + ">" + el.dataset.jumpTarget);
  assert.deepEqual(jumps, ["a11y>pm-motion-sel", "display>pm-hudprofile-sel", "display>pm-hudscale", "display>pm-hudmetrics-sel"]);
});

test("cosmetic presets retain accessibility and units without writing those preferences", () => {
  const preferences = { motion: "reduce", textSize: "larger", uiScale: 137.5, uiContrast: "high", cvdMode: "tritan", speedUnits: "mph", cbCues: "on" };
  for (const {id: preset} of load().body.PRESETS) {
    const { studio, values, writes } = load(preferences);
    const before = plain(studio.snapshot());
    studio.applyPreset(preset);
    for (const [key, value] of Object.entries(preferences)) {
      assert.equal(values[key], value, preset + " preserves " + key);
      assert.ok(!writes.includes(key), preset + " leaves storage untouched for " + key);
    }
    studio.undo(); assert.deepEqual(plain(studio.snapshot()), before);
  }
});

// Bryce's installed-app profile, copied from his live settings export of 2026-11-09
// (PR #5264; inline here because that file belongs to that PR until it lands).
const LIVE = Object.freeze({ uiScale: 61, textSize: "large", uiContrast: "high", homeScene: "static",
  titleLayout: { v: 2, wide: { btns: { x: 50, y: -42, size: 60, width: 49 }, title: { x: -50, y: 2, size: 100 }, art: { x: 0, y: 0, size: 100 }, layout: "grid", side: "auto" } },
  hudLayout: { v: 4, standard: { cockpit: {}, helmet: { tower: { x: 0, y: 0, s: 80 }, limits: { x: -73.97, y: -2.83, s: 70 } } } }, layoutPreset: "shipped" });

test("preset tiles keep Bryce's live UI SIZE, main-menu layout and ARRANGE HUD layout (#5058)", () => {
  for (const {id: preset} of load().body.PRESETS) {
    const { studio, values, writes } = load(structuredClone(LIVE));
    assert.equal(studio.applyPreset(preset), true);
    for (const key of ["uiScale", "titleLayout", "hudLayout", "layoutPreset", "textSize", "uiContrast"]) {
      assert.equal(new Set(writes).has(key), false, preset + " leaves " + key + " unwritten");
      assert.deepEqual(plain(values[key]), plain(LIVE[key]), preset + " keeps " + key);
    }
  }
});

test("preset tiles keep custom HUD sizes, opacities, the pause layout and screen looks; a named look is merged (#5058)", () => {
  const mine = { ...structuredClone(LIVE), hudScale: 155.25, hudBtnScale: 245, hudBtnOpacity: 65, hudPanelOpacity: 80,
    pauseLayout: "sidebar", pauseSide: "right", pauseDim: "soft", lookGarage: { btn: 125, pw: 135 }, lookCareer: { density: "tight", corners: "sharp" }, lookDesigner: { size: 150 } };
  for (const {id: preset} of load().body.PRESETS) {
    const { studio, values, writes } = load(structuredClone(mine));
    studio.applyPreset(preset);
    for (const key of ["hudScale", "hudBtnScale", "hudBtnOpacity", "hudPanelOpacity", "titleLayout", "pauseLayout", "pauseSide", "pauseDim", "lookGarage", "lookDesigner"]) {
      assert.equal(new Set(writes).has(key), false, preset + " leaves " + key + " unwritten");
      assert.deepEqual(plain(values[key]), plain(mine[key]), preset + " keeps " + key);
    }
    const named = load().body.PRESETS.find((p) => p.id === preset).values.lookCareer;
    assert.deepEqual(plain(values.lookCareer), { ...mine.lookCareer, ...named }, preset + " merges lookCareer");
  }
});

test("scene chip, profile apply and UNDO keep Bryce's live profile; RESET SCOPE is the one path that resets it and UNDO brings it back", () => {
  const { studio, values } = load(structuredClone(LIVE));
  const same = (why) => { for (const key of ["uiScale", "titleLayout", "hudLayout"]) assert.deepEqual(plain(values[key]), plain(LIVE[key]), why + " keeps " + key); };
  studio.setScene("garage"); same("scene chip");
  studio.saveProfile("Mine"); studio.applyPreset("broadcast"); same("preset");
  assert.equal(studio.loadProfile("profile-1"), true); same("profile apply"); assert.equal(values.homeScene, "garage");
  studio.undo(); same("UNDO"); studio.undo(); same("second UNDO");
  studio.reset("global");
  assert.equal(values.uiScale, null);
  assert.deepEqual(plain(values.hudLayout), plain(LIVE.hudLayout), "ARRANGE HUD is not a Studio key");
  studio.undo(); same("UNDO after RESET SCOPE");
});

test("no preset value names a key presets preserve (no dead FOCUS / SUNLIGHT values)", () => {
  const { body } = load(), preserved = new Set(body.PRESET_PRESERVE);
  for (const k of ["uiScale", "hudScale", "hudBtnScale", "titleLayout", "pauseLayout"]) assert.equal(preserved.has(k), true, k);
  for (const p of body.PRESETS) for (const k of Object.keys(p.values)) assert.equal(preserved.has(k), false, p.id + " sets preserved key " + k);
});

test("DESIGNER SIZE (lookDesigner) is a Studio visual key: profiles carry it and RESET SCOPE covers it (#5060)", () => {
  const { studio, values } = load({ lookDesigner: { size: 150 } });
  assert.equal(studio.VISUAL_KEYS.includes("lookDesigner"), true);
  studio.saveProfile("D"); assert.deepEqual(plain(studio.profiles()[0].values.lookDesigner), { size: 150 });
  studio.reset("global"); assert.equal(values.lookDesigner, null);
  studio.undo(); assert.deepEqual(plain(values.lookDesigner), { size: 150 });
});

test("HUD preview prints the speed in the chosen unit only (#5058)", () => {
  const h = loadStudioRenderCounts(), descendants = node => [node, ...node.children.flatMap(descendants)];
  const all = () => descendants(h.dom.byId("appearance-studio"));
  const speed = () => all().find(node => node.dataset.as === "preview-speed").textContent;
  h.dom.dispatch(all().find(node => node.tagName === "BUTTON" && node.textContent === "HUD"), { type: "click", bubbles: true });
  assert.equal(speed(), "287 KM/H");
  h.studio.applySnapshot({ ...h.studio.snapshot(), speedUnits: "mph" });
  assert.equal(speed(), "178 MPH");
});

test("profile application obeys selected screen scope and undo restores the affected screen", () => {
  const dom = makeDom(), panel = dom.byId("pm-panel-appearance");
  panel.prepend = node => panel.insertBefore(node, panel.firstChild);
  const { studio, values } = load({ homeScene: "garage", uiTheme: "light", motion: "reduce" }, true, false, dom.document);
  studio.saveProfile("Garage light");
  studio.applySnapshot({ ...studio.snapshot(), homeScene: "night", uiTheme: "dark", motion: "off" });
  const before = plain(studio.snapshot());
  const descendants = el => [el, ...el.children.flatMap(descendants)];
  const buttons = descendants(panel).filter(el => el.tagName === "BUTTON");
  buttons.find(el => el.textContent === "This screen").click();
  buttons.find(el => el.textContent === "APPLY PROFILE").click();
  assert.equal(values.homeScene, "garage");
  assert.equal(values.uiTheme, "dark"); assert.equal(values.motion, "off");
  studio.undo(); assert.deepEqual(plain(studio.snapshot()), before);
  studio.loadProfile("profile-1", "global");
  assert.equal(values.uiTheme, "light"); assert.equal(values.motion, "reduce");
});

// Album rows carry no full image, as PhotoStudio.album() returns them; albumImage(id) reads it (#16435).
const FULL = "data:image/jpeg;base64,RlVMTA==";
function photoPickerHarness(album, setBackground = () => true, albumImage = async () => FULL) {
  const dom = makeDom(), panel = dom.byId("pm-panel-appearance");
  panel.prepend = node => panel.insertBefore(node, panel.firstChild);
  const observers = [];
  const result = load({ homeScene: "photo" }, true, false, dom.document, {
    PhotoStudio: { album, albumImage, setBackground, slotFor: (a) => (a && a <= 0.8 ? "portrait" : "landscape") },
    ScreenLooks: { endPeek() {}, normalize: (_id, value) => value, apply() {}, refresh() {} },
    MutationObserver: class { constructor(cb) { observers.push(cb); } observe() {} },
  });
  const descendants = node => [node, ...node.children.flatMap(descendants)];
  const nodes = descendants(panel), find = text => nodes.find(node => node.textContent === text);
  return { ...result, dom, panel, observers, select: nodes.find(node => node.getAttribute("aria-label") === "Saved photo"),
    preview: nodes.find(node => node.dataset.as === "photo-preview"), box: nodes.find(node => node.dataset.as === "photo-picker"),
    note: nodes.find(node => node.dataset.as === "photo-picker").children.at(-1), choose: find("CHOOSE PHOTO"), refresh: find("REFRESH PHOTOS") };
}
const photoTick = () => new Promise(resolve => setImmediate(resolve));

test("saved photo picker previews only on selection and persists only on explicit Choose", async () => {
  const saved = [], rows = Array.from({ length: 8 }, (_, i) => ({ id: String(i), title: "Photo " + i, thumb: "data:image/jpeg;base64,AAAA" }));
  const reads = [];
  const h = photoPickerHarness(async () => rows, thumb => { saved.push(thumb); return true; }, async (id) => { reads.push(id); return FULL; });
  await photoTick();
  assert.equal(h.select.tagName, "SELECT"); assert.equal(h.select.children.length, 7, "six photos plus prompt");
  assert.equal(h.choose.disabled, true); assert.equal(h.preview.hidden, true); assert.deepEqual(saved, []);
  h.select.value = "2"; h.dom.dispatch(h.select, { type: "change" });
  assert.equal(h.preview.src, rows[2].thumb); assert.equal(h.preview.alt, "Preview: Photo 2");
  assert.equal(h.choose.disabled, false); assert.deepEqual(saved, []);
  h.choose.click(); await photoTick(); assert.deepEqual(reads, ["2"]); assert.deepEqual(saved, [FULL], "the full picture, never the preview"); assert.equal(h.studio.scene().mode, "photo");
  assert.equal(h.note.textContent, "Photo 2 chosen as your menu background.");
  assert.ok(h.panel.querySelectorAll("button").some(button => button.textContent === "PHOTO STUDIO & MY BACKGROUND"), "import door retained");
  assert.ok(h.panel.querySelectorAll("button").some(button => button.id === "appearance-profile-reset"), "reset retained");
});

test("the picker files a portrait-aspect photo in the portrait slot whatever the orientation (#7157)", async () => {
  const calls = [], rows = [{ id: "0", title: "Tall", thumb: "data:image/jpeg;base64,AAAA", aspect: 0.8 }];
  const h = photoPickerHarness(async () => rows, (img, slot) => { calls.push(slot); return true; });
  await photoTick(); h.select.value = "0"; h.dom.dispatch(h.select, { type: "change" }); h.choose.click(); await photoTick();
  assert.deepEqual(calls, ["portrait"]);
});

test("saved photo empty, failed load and failed background writes are recoverable", async () => {
  let mode = "empty", writes = 0;
  const h = photoPickerHarness(async () => {
    if (mode === "failure") throw new Error("Unavailable");
    return mode === "empty" ? [] : [{ id: "safe", title: "Safe", thumb: "data:image/png;base64,AAAA" }, { id: "unsafe", thumb: "https://invalid.test/photo" }];
  }, () => { writes++; return false; });
  await photoTick(); assert.equal(h.note.textContent, "No saved photos yet. Open Photo Studio to import or capture a photo, then save it."); assert.equal(h.select.disabled, true);
  mode = "failure"; h.refresh.click(); await photoTick(); assert.equal(h.note.textContent, "Saved photos could not load. Try Refresh, or open Photo Studio to import a photo."); assert.equal(h.choose.disabled, true);
  mode = "saved"; h.refresh.click(); await photoTick(); assert.equal(h.select.children.length, 2); assert.equal(h.select.disabled, false);
  h.select.value = "safe"; h.dom.dispatch(h.select, { type: "change" }); h.choose.click(); await photoTick();
  assert.equal(writes, 1); assert.equal(h.note.textContent, "Background could not be saved. Your current background stays in place; try again or import through Photo Studio."); assert.equal(h.studio.scene().mode, "photo");
});

test("a full picture that cannot be read leaves the background as it is (#16435)", async () => {
  for (const read of [async () => null, async () => { throw new Error("IDB gone"); }]) {
    const saved = [], h = photoPickerHarness(async () => [{ id: "a", title: "A", thumb: "data:image/jpeg;base64,AAAA" }], (img) => { saved.push(img); return true; }, read);
    await photoTick(); h.select.value = "a"; h.dom.dispatch(h.select, { type: "change" }); h.choose.click(); await photoTick();
    assert.deepEqual(saved, []);
    assert.equal(h.note.textContent, "Full-size photo unavailable. Your current background stays in place.");
  }
});

test("the newest CHOOSE tap wins, and one that outlives the panel sets nothing (#16435)", async () => {
  const saved = [], reads = [], rows = ["a", "b"].map((id) => ({ id, title: id, thumb: "data:image/jpeg;base64,AAAA" }));
  const h = photoPickerHarness(async () => rows, (img) => { saved.push(img); return true; }, () => new Promise((resolve) => reads.push(resolve)));
  const choose = (id) => { h.select.value = id; h.dom.dispatch(h.select, { type: "change" }); h.choose.click(); };
  await photoTick(); choose("a"); choose("b");
  reads[1](FULL + "b"); await photoTick(); reads[0](FULL + "a"); await photoTick();
  assert.deepEqual(saved, [FULL + "b"]);
  const show = (on) => { h.panel.hidden = !on; for (const notify of h.observers) notify(); };
  choose("a"); show(false); show(true); await photoTick();
  reads[2](FULL); await photoTick();
  assert.equal(saved.length, 1);
});

test("saved photo refresh ignores superseded responses and responses after Appearance closes", async () => {
  const pending = [], h = photoPickerHarness(() => new Promise(resolve => pending.push(resolve)));
  h.refresh.click();
  pending[1]([{ id: "new", title: "New", thumb: "data:image/jpeg;base64,BBBB" }]); await photoTick();
  pending[0]([{ id: "old", title: "Old", thumb: "data:image/jpeg;base64,AAAA" }]); await photoTick();
  assert.equal(h.select.children[1].value, "new");
  h.refresh.click(); h.panel.hidden = true; h.observers[0]();
  pending[2]([{ id: "closed", title: "Closed", thumb: "data:image/jpeg;base64,CCCC" }]); await photoTick();
  assert.equal(h.select.children[1].value, "new"); assert.equal(h.box.hasAttribute("aria-busy"), false);
});

// Count real Studio DOM rebuilds, while keeping timers deterministic and avoiding
// scene rendering. The assertions also check the state those renders must show.
function loadStudioRenderCounts(saved = {}, { desktop = false } = {}) {
  const dom = makeDom(), panel = dom.byId("pm-panel-appearance");
  panel.prepend = node => panel.insertBefore(node, panel.firstChild);
  const advanced = dom.document.createElement("input"); panel.appendChild(advanced);
  if (desktop) dom.document.body.classList.add("desktop");
  const values = { homeScene: "static", ...saved }, subscribers = [], timers = new Map(), microtasks = [];
  let timerId = 0;
  const store = { get: (key, fallback) => key in values ? values[key] : fallback,
    set(key, value) { values[key] = value; for (const fn of subscribers) fn({ key }); return true; },
    subscribe: fn => subscribers.push(fn) };
  const { studio } = load({}, true, false, dom.document, {
    GameStore: { store }, setTimeout: fn => { const id = ++timerId; timers.set(id, fn); return id; },
    clearTimeout: id => timers.delete(id), queueMicrotask: fn => microtasks.push(fn),
  });
  const descendants = node => [node, ...node.children.flatMap(descendants)];
  const root = dom.byId("appearance-studio"), nodes = descendants(root);
  const preview = nodes.find(node => node.dataset.as === "preview");
  const profiles = nodes.find(node => node.getAttribute("aria-label") === "Saved appearance profiles");
  const counts = { preview: 0, profiles: 0 };
  for (const [key, node] of Object.entries({ preview, profiles })) {
    const replace = node.replaceChildren;
    node.replaceChildren = (...children) => { counts[key]++; return replace(...children); };
  }
  const flush = () => {
    while (microtasks.length) microtasks.shift()();
    for (const [id, fn] of timers) { timers.delete(id); fn(); }
  };
  function expectRenders(action, expected = 1) {
    counts.preview = counts.profiles = 0; action(); flush();
    assert.deepEqual(counts, { preview: expected, profiles: expected });
  }
  return { studio, dom, root, nodes, profiles, values, store, advanced, expectRenders };
}

test("Studio renders choices, presets, Undo, reset and profile application once with final state", () => {
  const h = loadStudioRenderCounts(), { studio, expectRenders } = h;
  const preset = h.nodes.find(node => node.dataset.preset === "broadcast");
  const camera = h.nodes.find(node => node.id === "as-homeCamera").children;
  const front = camera.find(node => node.textContent === "Front");
  front.focus();
  expectRenders(() => h.dom.dispatch(front, { type: "click", bubbles: true }));
  assert.equal(studio.homeCamera(), "front");
  assert.equal(front.getAttribute("aria-pressed"), "true");
  assert.equal(h.dom.document.activeElement, front);
  assert.equal(h.root.contains(front), true, "choice and focused node survive preview rendering");
  const beforePreset = plain(studio.snapshot());
  expectRenders(() => studio.applyPreset("broadcast"));
  assert.equal(preset.getAttribute("aria-pressed"), "true");
  expectRenders(() => assert.equal(studio.undo(), true));
  assert.deepEqual(plain(studio.snapshot()), beforePreset);
  assert.equal(preset.getAttribute("aria-pressed"), "false", "Undo paints the cleared preset immediately");
  studio.saveProfile("Front camera");
  expectRenders(() => studio.setHomeCamera("rear"));
  expectRenders(() => assert.equal(studio.loadProfile("profile-1"), true));
  assert.equal(studio.homeCamera(), "front");
  assert.equal(h.profiles.value, "profile-1", "profile selection is set before rendering");
  expectRenders(() => studio.reset());
  assert.equal(studio.homeCamera(), "side");
  assert.equal(h.profiles.value, "profile-1");
  expectRenders(() => assert.equal(studio.undo(), true));
  assert.equal(studio.homeCamera(), "front");
});

test("Studio renders external changes and advanced input/click history without losing updates", () => {
  const h = loadStudioRenderCounts(), { studio, expectRenders } = h;
  expectRenders(() => h.store.set("homeCamera", "rear"));
  assert.equal(studio.homeCamera(), "rear");
  // These advanced owners predate store subscriptions: exercise their event path
  // independently so removing rendering from remember() cannot drop the update.
  for (const [type, value] of [["input", "front"], ["click", "hero"]]) {
    const before = plain(studio.snapshot());
    expectRenders(() => {
      h.values.homeCamera = value;
      h.dom.dispatch(h.advanced, { type, bubbles: true });
    });
    const choices = h.nodes.find(node => node.id === "as-homeCamera").children;
    assert.equal(choices.find(node => node.textContent.toLowerCase() === value).getAttribute("aria-pressed"), "true");
    expectRenders(() => assert.equal(studio.undo(), true));
    assert.deepEqual(plain(studio.snapshot()), before);
  }
  expectRenders(() => h.dom.dispatch(h.advanced, { type: "click", bubbles: true }), 0);
});

test("Studio coalesces an advanced click and its store notification while preserving scene events and Undo", () => {
  const h = loadStudioRenderCounts(), { studio, expectRenders } = h;
  const before = plain(studio.snapshot()), scenes = [];
  studio.attach({}); // Establish the initial scene key before counting changes.
  studio.onSceneChange(() => scenes.push(studio.homeCamera()));
  h.advanced.addEventListener("click", () => h.store.set("homeCamera", "front"));
  expectRenders(() => h.dom.dispatch(h.advanced, { type: "click", bubbles: true }));
  assert.equal(studio.homeCamera(), "front");
  assert.deepEqual(scenes, ["front"], "the delayed subscription still notifies scene owners after the click rendered");
  const choices = h.nodes.find(node => node.id === "as-homeCamera").children;
  assert.equal(choices.find(node => node.textContent === "Front").getAttribute("aria-pressed"), "true");
  expectRenders(() => h.dom.dispatch(h.advanced, { type: "click", bubbles: true }), 0);
  assert.deepEqual(scenes, ["front"], "an unchanged click neither renders nor repeats scene notification");
  expectRenders(() => assert.equal(studio.undo(), true));
  assert.deepEqual(plain(studio.snapshot()), before);
  assert.deepEqual(scenes, ["front", "side"]);
  expectRenders(() => assert.equal(studio.undo(), false), 0);
});

test("combined profiles restore placement, touch docks and cockpit while earlier profiles leave them alone", () => {
  const dock = vm.runInNewContext(fs.readFileSync(absSrc("js/ui/dock-layout.js"), "utf8") + "\nDockLayout", {}, { filename: absSrc("js/ui/dock-layout.js") });
  const globals = { HudLayout: { migrate: v => ({ standard: v.standard }), apply() {} },
    DockLayout: dock, SettingsExport: { normalizePlacement: v => v } };
  const customized = { L: { x: -0.02, y: 0.1 }, gap: 32, layout: "pedal-row", controls: { "btn-brake": { shape: "round", size: 140 } } };
  const mine = { hudLayout: LIVE.hudLayout, hudBtnShape: "square", dockLayout: plain(dock.normalize({ buttons: customized })),
    screenPlacement: { v: 1, screens: { carsetup: { portrait: { panel: { width: 50 } } },
      "home-style": { landscape: { buttons: { textSize: 1.15, buttonHeight: 64 } } } } } };
  const { studio, values } = load({ ...mine, appearanceProfiles: [{ id: "old", name: "Earlier", values: { uiTheme: "light" } }] }, true, false, undefined, globals);
  studio.reset("screen");
  assert.deepEqual(plain(values.screenPlacement.screens), { carsetup: mine.screenPlacement.screens.carsetup });
  studio.undo();
  assert.deepEqual(plain(values.screenPlacement), mine.screenPlacement);
  studio.saveProfile("Phone");
  studio.applyPreset("focus");
  assert.equal(values.hudBtnShape, "square");
  assert.equal(values.dockLayout.buttons.controls["btn-brake"].size, 140);
  studio.loadProfile("old");
  for (const [key, value] of Object.entries(mine)) assert.deepEqual(plain(values[key]), value);
  studio.applySnapshot({ ...studio.snapshot(), hudLayout: null, dockLayout: null, hudBtnShape: null, screenPlacement: null });
  studio.loadProfile("profile-1");
  for (const [key, value] of Object.entries(mine)) assert.deepEqual(plain(values[key]), value);
  studio.undo();
  for (const key of Object.keys(mine)) assert.equal(values[key], null);
});

test("the real screen picker, theme preview and profile target are independent", () => {
  const dom = makeDom(), doc = dom.document, panel = dom.byId("pm-panel-appearance");
  panel.prepend = node => panel.insertBefore(node, panel.firstChild);
  const screen = width => ({ portrait: { panel: { width } } });
  const layouts = width => ({ v: 1, screens: { results: screen(width), "home-style": screen(width + 2), "pm-panel-graphics": screen(width + 4) } });
  const touch = { dockLayout: { buttons: { gap: 32 } }, hudBtnShape: "square", hudBtnScale: 140, hudBtnOpacity: 70 };
  const { studio, values } = load({ ...touch, screenPlacement: layouts(60), lookPopups: { dim: "solid" }, homeScene: "garage" }, true, false, doc, {
    DockLayout: { normalize: value => value }, SettingsExport: { normalizePlacement: value => value }
  });
  studio.saveProfile("Earlier arrangements");
  studio.applySnapshot({ ...studio.snapshot(), screenPlacement: layouts(70), lookPopups: { dim: "glass" }, homeScene: "night" });
  // Supply the select/option and data-attribute reflection used by the real picker.
  const descendants = el => [el, ...el.children.flatMap(descendants)];
  for (const el of descendants(panel)) if (el.dataset.as) el.setAttribute("data-as", el.dataset.as);
  const create = doc.createElement;
  doc.createElement = tag => {
    const el = create(tag);
    if (tag === "select") {
      el.add = option => el.appendChild(option);
      Object.defineProperty(el, "selectedOptions", { get: () => el.children.filter(option => option.value === el.value) });
    }
    return el;
  };
  let racing = false;
  const pickerContext = vm.createContext({
    window: { UiLayers: { inRace: () => racing } }, document: doc, location: { search: "" }, URLSearchParams, queueMicrotask: fn => fn(),
    MutationObserver: class { observe() {} }, CustomEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    Option: function (text, value) { return Object.assign(create("option"), { text, value }); }
  });
  for (const file of ["js/ui/screen-regions.js", "js/ui/appearance-arrangement-picker.js"]) {
    vm.runInContext(fs.readFileSync(absSrc(file), "utf8"), pickerContext, { filename: absSrc(file) });
  }
  // #14168 f15: the Data Hub tabs stretch to the strip and draw their underline at the bottom, so a saved height floated it.
  assert.equal(pickerContext.window.ScreenRegions.datahub.regions.navigation.height, false, "the .dh-tabs strip takes no saved height");
  const picker = panel.querySelector("#appearance-arrange-screen");
  const profileTarget = panel.querySelector("#appearance-profile-target");
  const reset = panel.querySelector("#appearance-profile-reset");
  assert.equal(panel.querySelector("#appearance-screen-layouts").firstChild.id, "appearance-arrange");
  assert.equal(picker.parentElement.querySelector("label").htmlFor, picker.id);
  const button = text => panel.querySelectorAll("button").find(el => el.textContent === text);
  const pick = id => { picker.value = id; dom.dispatch(picker, { type: "change" }); };
  const scopeTo = id => { profileTarget.value = id; dom.dispatch(profileTarget, { type: "change" }); };
  const hint = panel.querySelector("#appearance-arrange-help");
  pick("telemetry-detail");
  assert.equal(hint.textContent, "Open a lap in Data Hub. Choose Charts & Track or Track View, then Start arranging.");
  pick("flyby-card");
  assert.ok(button("Arrange Flyby track card"));
  pick("hud");
  assert.equal(hint.textContent, "Preview the race HUD with sample readouts. Apply or Cancel returns to Appearance.");
  pick("touch-controls");
  assert.equal(button("Arrange Touch controls").disabled, true);
  racing = true;
  const brake = dom.byId("btn-brake");
  brake.hidden = true;
  pick("touch-controls");
  assert.equal(button("Arrange Touch controls").disabled, true);
  brake.hidden = false;
  const launches = [];
  pickerContext.DockLayout = { openArrange: (mode, opener) => launches.push([mode, opener]) };
  pick("touch-controls");
  const touchDoor = button("Arrange Touch controls");
  touchDoor.click();
  pick("hud");
  const hudDoor = button("Arrange Race HUD");
  hudDoor.click();
  assert.deepEqual(launches, [["buttons", touchDoor], ["hud", hudDoor]]);
  racing = false;
  pick("touch-controls");
  button("This screen").click();
  scopeTo("touch-controls");
  button("TRACK SELECTOR").click();
  assert.equal(picker.value, "touch-controls", "the preview never changes the layout target");
  assert.equal(profileTarget.value, "touch-controls", "the preview never changes the profile target");
  const tiles = panel.querySelectorAll("button").filter(el => el.dataset.preset);
  assert.ok(tiles.length && tiles.every(el => !el.disabled), "theme presets always apply globally");
  assert.equal(studio.applyPreset("paddock", "screen"), false);
  scopeTo("hud");
  assert.equal(reset.textContent, "Reset Race HUD");
  reset.click();
  for (const [key, value] of Object.entries(touch)) assert.deepEqual(plain(values[key]), value);
  scopeTo("touch-controls");
  reset.click();
  for (const key of Object.keys(touch)) assert.equal(values[key], null);
  button("APPLY PROFILE").click();
  for (const [key, value] of Object.entries(touch)) assert.deepEqual(plain(values[key]), value);
  scopeTo("results");
  button("APPLY PROFILE").click();
  assert.deepEqual(plain(values.screenPlacement.screens), { ...layouts(70).screens, results: screen(60) });
  assert.equal(values.lookPopups.dim, "glass");
  reset.click();
  const others = { "home-style": screen(72), "pm-panel-graphics": screen(74) };
  assert.deepEqual(plain(values.screenPlacement.screens), others);
  assert.equal(values.lookPopups.dim, "glass");
  pick("popups");
  assert.equal(profileTarget.value, "results", "choosing a layout target leaves the profile target alone");
  scopeTo("popups");
  const advanced = doc.createElement("details"), popupFold = doc.createElement("details"), summary = doc.createElement("summary");
  popupFold.id = "pm-look-popups"; popupFold.appendChild(summary); advanced.appendChild(popupFold); panel.appendChild(advanced);
  button("Edit shared popup style").click();
  assert.equal(advanced.open, true); assert.equal(popupFold.open, true);
  assert.equal(doc.activeElement, summary);
  button("APPLY PROFILE").click();
  assert.equal(values.lookPopups.dim, "solid");
  reset.click();
  assert.equal(values.lookPopups, null);
  assert.deepEqual(plain(values.screenPlacement.screens), others);
  scopeTo("pm-panel-graphics");
  button("APPLY PROFILE").click();
  assert.deepEqual(plain(values.screenPlacement.screens), { ...others, "pm-panel-graphics": screen(64) });
  reset.click();
  assert.deepEqual(plain(values.screenPlacement.screens), { "home-style": screen(72) });
  assert.equal(values.homeScene, "night");
  scopeTo("wheel");
  assert.equal(button("APPLY PROFILE").disabled, true);
  assert.equal(reset.disabled, true);
  button("All screens").click();
  assert.equal(button("APPLY PROFILE").disabled, false);
  assert.equal(reset.disabled, false);
});

test("Home scene subscribers work before first Appearance visit and can unsubscribe after the transfer", () => {
  const values = {};
  const store = { get: (key, fallback) => values[key] ?? fallback, set: (key, value) => { values[key] = value; return true; } };
  const ctx = vm.createContext({ GameStore:{store}, Log:{warn() {}}, setTimeout, clearTimeout });
  ensureM4(ctx);
  vm.runInContext(source, ctx, { filename: absSrc("js/ui/appearance-studio.js") });
  let changes = 0;
  const unsubscribe = ctx.AppearanceStudio.onSceneChange(() => changes++);
  ctx.AppearanceStudio.setScene("garage");
  assert.equal(changes, 1);
  ensureM4(ctx);
  loadDom(ctx);   // Dom.paintPressed (#9550): dom.js loads long before the Studio
  vm.runInContext(bodySource, ctx, { filename: absSrc("js/ui/appearance-studio-ui.js") });
  assert.equal(ctx.AppearanceStudio.loaded(), true);
  ctx.AppearanceStudio.setScene("night");
  assert.equal(changes, 2);
  unsubscribe();
  ctx.AppearanceStudio.setScene("track");
  assert.equal(changes, 2);
});

test("ADJUST BACKGROUND (#10272) opens the frame editor for the chosen photo and hands focus back to its button", async () => {
  const dom = makeDom(), panel = dom.byId("pm-panel-appearance");
  panel.prepend = node => panel.insertBefore(node, panel.firstChild);
  let bg = "", opened = [];
  const rows = [{ id: "0", title: "Pit wall", thumb: "data:image/jpeg;base64,AAAA" }];
  load({ homeScene: "photo" }, true, false, dom.document, {
    PhotoStudio: { album: async () => rows, albumImage: async () => FULL, setBackground: (img) => { bg = img; return true; }, slotFor: () => "landscape", background: () => bg,
      adjust: (opts) => { opened.push(opts); return Promise.resolve(true); } },
    ScreenLooks: { endPeek() {}, normalize: (_id, value) => value, apply() {}, refresh() {} },
    MutationObserver: class { observe() {} },
  });
  await photoTick();
  const adjust = dom.byId("ap-photo-adjust");
  assert.equal(adjust.textContent, "ADJUST BACKGROUND");
  assert.equal(adjust.disabled, true, "no photo yet: nothing to frame");
  const select = dom.byId("ap-photo-select"); select.value = "0"; dom.dispatch(select, { type: "change" });
  dom.byId("ap-photo-choose").click(); await photoTick();
  assert.equal(adjust.disabled, false, "a chosen photo can be framed");
  adjust.click();
  assert.equal(opened.length, 1);
  assert.equal(opened[0].opener, adjust, "the editor returns focus to this button");
});

// #14306: the real PhotoStudio.adjust (its download held by the test) behind the real Appearance caller.
const ADJUST_FAILED = "The background editor could not open. Choose a photo first, or try again.";
async function adjustHarness() {
  const dom = makeDom(), panel = dom.byId("pm-panel-appearance"), observers = [], loads = [], opened = [];
  panel.prepend = node => panel.insertBefore(node, panel.firstChild);
  const stub = vm.createContext({ Log: { info() {}, warn() {} }, document: dom.document, window: {}, localStorage: { getItem: () => null },
    ScriptLoader: { create: () => ({ load: () => new Promise((resolve, reject) => loads.push({ resolve, reject })) }) } });
  vm.runInContext(fs.readFileSync(new URL("../../js/ui/photo-studio.js", import.meta.url), "utf8").replace(/^const PhotoStudio/m, "var PhotoStudio"),
    stub, { filename: absSrc("js/ui/photo-studio.js") });
  load({ homeScene: "photo" }, true, false, dom.document, {
    PhotoStudio: { album: async () => [], background: () => "data:image/jpeg;base64,AAAA", adjust: stub.PhotoStudio.adjust },
    ScreenLooks: { endPeek() {}, normalize: (_id, value) => value, apply() {}, refresh() {} },
    MutationObserver: class { constructor(cb) { observers.push(cb); } observe() {} },
    requestAnimationFrame: fn => { setImmediate(fn); return 1; },
  });
  const settle = async () => { for (let i = 0; i < 4; i++) await photoTick(); };
  await settle();
  const note = panel.querySelectorAll("section").find(n => n.dataset.as === "photo-picker").children.at(-1);
  const show = async (on) => { panel.hidden = !on; for (const cb of observers) cb(); if (on) await settle(); };
  return { opened, loads, settle, show, note: () => note.textContent,
    refresh: () => panel.querySelectorAll("button").find(b => b.textContent === "REFRESH PHOTOS").click(),
    tap: async () => { dom.byId("ap-photo-adjust").click(); await settle(); },
    arrive: async () => { stub.PhotoFrameEditor = { open: o => { opened.push(o); return true; } }; loads.at(-1).resolve(); await settle(); },
    fail: async () => { loads.at(-1).reject(new Error("offline")); await settle(); } };
}

test("#14306: a successful ADJUST BACKGROUND clears the note an earlier failure left", async () => {
  const h = await adjustHarness();
  await h.tap(); await h.fail();
  assert.equal(h.note(), ADJUST_FAILED); assert.equal(h.opened.length, 0);
  await h.tap(); await h.arrive();
  assert.equal(h.opened.length, 1);
  assert.notEqual(h.note(), ADJUST_FAILED);
  h.opened[0].onClose("cancel");
  assert.equal(h.note(), "", "closing without saving leaves no failure behind");
  await h.tap(); h.opened[1].onClose("done");
  assert.equal(h.note(), "Background framing saved.");
});

for (const back of [false, true]) test(`#14306: a download that lands after Appearance is ${back ? "closed and reopened" : "closed"} opens nothing, and the next tap works`, async () => {
  const h = await adjustHarness();
  await h.tap(); assert.equal(h.loads.length, 1);
  await h.show(false); if (back) await h.show(true);
  await h.arrive();
  assert.equal(h.opened.length, 0, "the asking visit is over");
  assert.notEqual(h.note(), ADJUST_FAILED);
  if (!back) await h.show(true);
  await h.tap();
  assert.equal(h.opened.length, 1); assert.equal(h.loads.length, 1, "the late download is reused");
});

test("#14306: a failure still shows after a superseded tap or a photo refresh during the download", async () => {
  const again = await adjustHarness();
  await again.tap(); await again.show(false); await again.show(true); await again.tap(); await again.fail();
  assert.equal(again.note(), ADJUST_FAILED, "the older visit's tap does not clear the newer tap's note");
  const refreshed = await adjustHarness();
  await refreshed.tap(); refreshed.refresh(); await refreshed.settle(); await refreshed.fail();
  assert.equal(refreshed.note(), ADJUST_FAILED);
});

test("#14306: REFRESH PHOTOS during the download does not drop the tap", async () => {
  const h = await adjustHarness();
  await h.tap(); h.refresh(); await h.settle(); await h.arrive();
  assert.equal(h.opened.length, 1);
});

test("Screen to arrange select (#appearance-arrange-screen) is themed, not a UA native control (#11126)", async () => {
  const { cssRules } = await import("../helpers/css-rules.mjs");
  const rules = cssRules(fs.readFileSync(new URL("../../css/appearance-studio.css", import.meta.url), "utf8"));
  const unconditional = r => r.context.every(c => c.startsWith("@layer"));
  const shared = rules.findIndex(r => unconditional(r) && r.selector.split(",").map(s => s.trim()).includes("#appearance-arrange select"));
  const own = rules.findIndex(r => unconditional(r) && r.selector === "#appearance-arrange > select");
  assert.ok(shared >= 0 && own >= 0, "unconditional rules reach the arrange picker's select");
  const look = rules[shared], rule = rules[own];
  assert.deepEqual({ background: look.decls.get("background"), color: look.decls.get("color"), "border-radius": look.decls.get("border-radius") },
    { background: "var(--plate)", color: "var(--text)", "border-radius": "var(--r-md)" },
    "drawn by the theme tokens (re-pointed in light mode)");
  assert.deepEqual({ appearance: rule.decls.get("appearance"), "-webkit-appearance": rule.decls.get("-webkit-appearance") },
    { appearance: "none", "-webkit-appearance": "none" }, "not a UA native control");
  assert.ok(!rule.decls.has("background"), "no shorthand here: it would wipe the caret or fight the shared look");
  assert.ok(own > shared, "the caret longhands follow the shared background shorthand at equal specificity, so they survive");
  assert.equal(rule.decls.get("background-image")?.split("currentColor").length, 3, "a caret replaces the dropped native arrow");
});

test("#15166 global reset keeps newer titleLayout and hudLayout blobs and tells the player", () => {
  const titleLayout = { v: 3, wide: { btns: { x: 50 } }, tall: { btns: { x: 12 } } };
  const hudLayout = { v: 5, standard: { helmet: { tower: { x: 1, y: 2, s: 80 } } }, extra: { from: "future" } };
  const dom = makeDom(), panel = dom.byId("pm-panel-appearance");
  panel.prepend = (node) => panel.insertBefore(node, panel.firstChild);
  const descendants = (node) => [node, ...node.children.flatMap(descendants)];
  const { studio, values } = load({ titleLayout, hudLayout }, true, false, dom.document);
  studio.reset("global");
  assert.deepEqual(plain(values.titleLayout), titleLayout);
  assert.deepEqual(plain(values.hudLayout), hudLayout);
  const status = descendants(dom.byId("appearance-studio")).find((node) => node.dataset.as === "status");
  assert.match(status.textContent, /newer version are kept/i);
});

test("#11332 a snapshot round trip keeps a \"4\" HUD layout as v4 and a newer one unchanged", () => {
  const HudLayout = { migrate: (v) => ({ standard: plain(v.standard) }), apply() {} };
  const standard = { helmet: { tower: { x: 1, y: 2, s: 80 } } };
  // An empty store, so applying the snapshot really writes the layout row.
  const four = load({}, true, false, undefined, { HudLayout });
  four.studio.applySnapshot({ ...four.studio.snapshot(), hudLayout: { v: "4", standard } });
  assert.deepEqual(plain(four.values.hudLayout), { v: 4, standard }, "a \"4\" blob is written as v4, not cleared");
  const future = { v: 5, standard, byIsland: { left: {} }, novel: [1, 2] };
  const five = load({}, true, false, undefined, { HudLayout });
  five.studio.applySnapshot({ ...five.studio.snapshot(), hudLayout: structuredClone(future) });
  assert.deepEqual(plain(five.values.hudLayout), future, "a v5 blob passes through untouched");
  // A stored v5 blob survives a round trip of the Studio's own snapshot.
  const kept = load({ hudLayout: structuredClone(future) }, true, false, undefined, { HudLayout });
  assert.deepEqual(plain(kept.studio.snapshot().hudLayout), future);
  kept.studio.applySnapshot({ ...kept.studio.snapshot(), uiTheme: "light" });
  assert.deepEqual(plain(kept.values.hudLayout), future);
  // Older or junk versions are still dropped, as before.
  for (const junk of [{ standard }, { v: "x", standard }, { v: 3, standard }]) {
    assert.equal(kept.studio.normalizeSnapshot({ hudLayout: junk }).hudLayout, null, JSON.stringify(junk.v));
  }
});

// The iPhone island banks (HudLayout.save writes `byIsland`) ride in the same row: a Studio
// snapshot, profile or UNDO that rewrites the main layout must carry them, not erase them.
test("a HUD layout snapshot keeps the per-island byIsland banks through UNDO", () => {
  const HudLayout = { migrate: (v) => ({ standard: plain(v.standard) }), apply() {} };
  const byIsland = { left: { standard: { helmet: { tower: { x: 9, y: 3, s: 90 } } } }, right: {} };
  const before = { v: 4, standard: { helmet: { tower: { x: 1, y: 2, s: 80 } } }, byIsland };
  const s = load({ hudLayout: structuredClone(before) }, true, false, undefined, { HudLayout });
  const snap = s.studio.snapshot();
  assert.deepEqual(plain(snap.hudLayout).byIsland, byIsland, "the snapshot carries the island banks");
  s.values.hudLayout = { v: 4, standard: { helmet: { tower: { x: 5, y: 5, s: 100 } } }, byIsland };
  s.studio.applySnapshot(snap);
  assert.deepEqual(plain(s.values.hudLayout), before, "UNDO restores the main layout and keeps the island banks");
});

// #11332 F1: the HUD editor's phone preset is the other writer of hudLayout this issue covers.
const EDITOR = fs.readFileSync(new URL("../../js/ui/hud-layout-editor.js", import.meta.url), "utf8");
// The real module with the four globals applyPhonePreset reads; SettingsExport applies every row it is given.
function bootEditor(stored) {
  const values = structuredClone(stored), warns = [];
  const store = { get: (k, d) => k in values ? values[k] : d, set: (k, v) => { values[k] = v; return true; } };
  const ctx = vm.createContext({
    Log: { info() {}, warn: (_tag, msg) => warns.push(msg) },
    HudLayout: { arrangeSnapshot: () => ({}) },
    DockLayout: { load: (s) => s.get("dockLayout", null) || { buttons: { controls: {} } } },
    SettingsExport: { FORMAT: "apex26-settings-v1", applySettings(file) {
      let applied = 0;
      for (const group of Object.values(file.settings)) for (const [k, v] of Object.entries(group)) { store.set(k, v); applied++; }
      return { ok: true, applied };
    } },
  });
  vm.runInContext(EDITOR + "\nthis.HudLayoutEditor = HudLayoutEditor;", ctx, { filename: absSrc("js/ui/hud-layout-editor.js") });
  return { apply: () => ctx.HudLayoutEditor.applyPhonePreset(store), values, warns };
}

test("#11332 applyPhonePreset keeps a NEWER (v5) stored HUD layout and still sets the touch buttons", () => {
  const future = { v: 5, standard: { helmet: { tower: { x: 3, y: 4, s: 90 } } }, extra: { from: "the future" } };
  const t = bootEditor({ hudLayout: future });
  const result = t.apply();
  assert.equal(result.ok, true);
  assert.equal(result.keptLayout, true);
  assert.equal(result.applied, result.expected, "the caller's row count matches with the layout row left out");
  assert.deepEqual(plain(t.values.hudLayout), future, "the v5 blob stays in the store, byte for byte");
  assert.equal(t.values.hudBtnShape, "square", "the touch-button rows still apply");
  assert.ok(t.values.dockLayout, "the dock row still applies");
  t.apply();
  assert.equal(t.warns.length, 1, "logged once");
});

test("#11332 applyPhonePreset treats a \"4\" blob as v4 and keeps its Standard placements", () => {
  const tower = { x: 3, y: 4, s: 90 };
  const t = bootEditor({ hudLayout: { v: "4", standard: { helmet: { speed: tower }, other: { gear: { x: 1, y: 1, s: 100 } } } } });
  const result = t.apply();
  assert.equal(result.keptLayout, false);
  assert.equal(result.applied, 5);
  assert.equal(t.values.hudLayout.v, 4);
  assert.deepEqual(plain(t.values.hudLayout.standard.helmet.speed), tower, "the stored off-preset helmet entry survives the overlay");
  assert.deepEqual(plain(t.values.hudLayout.standard.other), { gear: { x: 1, y: 1, s: 100 } });
  assert.equal(t.warns.length, 0);
});

test("applySnapshot stores a look as its diff vs ship values, never the full normalized look (#14142 H8)", () => {
  const SHIP = { btn: 100, density: "roomy" };
  const ScreenLooks = { normalize: (_id, v) => ({ ...SHIP, ...v }), shipDef: (_id, k) => SHIP[k], apply() {}, refresh() {} };
  const { studio, values } = load({}, true, false, undefined, { ScreenLooks });
  studio.applySnapshot({ ...studio.snapshot(), lookRace: { btn: 150 } });
  assert.deepEqual(plain(values.lookRace), { btn: 150 }, "only the changed knob is pinned");
  studio.applySnapshot({ ...studio.snapshot(), lookRace: { ...SHIP } }, { history: false });
  assert.equal(values.lookRace, undefined, "a look equal to the ship values leaves the key unset");
  assert.equal(studio.storedValue("lookCareer", { btn: 100, density: "tight" }).density, "tight");
  assert.equal(studio.storedValue("motion", null), undefined);
});

test("normalizeSnapshot hands each titleLayout shape to TitleLayout.normalize (#14142 H10)", () => {
  const TitleLayout = { normalize: (v, sh) => ({ ...v, sh }) };
  const { studio } = load({}, true, false, undefined, { TitleLayout });
  const out = studio.normalizeSnapshot({ titleLayout: { v: 2, wide: { btns: { x: 3 } }, tall: { btns: { x: 1 } } } }).titleLayout;
  assert.equal(out.wide.sh, "wide");
  assert.equal(out.tall.sh, "tall");
});

// #15556 row 24: the preview wrote --preview-density and no rule read it. The live sheet's computed
// --compact-at is the answer: it carries the DENSITY choice and the phone rules (css/overlays.css, css/select.css).
test("the preview shows DENSITY as the live game lays the screen out in this window (#15556)", () => {
  const IDS = { "TRACK SELECTOR": "select", CAREER: "career", GARAGE: "garage", "DATA HUB": "datahub" };
  const spacing = (label, { height, scale = 1, compactAt }) => {
    const dom = makeDom(), panel = dom.byId("pm-panel-appearance"); panel.prepend = node => panel.insertBefore(node, panel.firstChild);
    const sheet = {}, host = { querySelector: q => q === ".sheet" ? sheet : null };
    const SCREENS = [{ id: IDS[label], target: () => host, knobs: label === "DATA HUB" ? [] : [{ k: "density" }] }];
    load({}, true, false, dom.document, {
      ScreenLooks: { normalize: (_id, v) => ({ ...v }), apply() {}, refresh() {}, SCREENS },
      window: { innerHeight: height, matchMedia: () => ({ matches: false }) },
      getComputedStyle: el => ({ getPropertyValue: key => key === "--compact-at" && el === sheet ? compactAt : key === "--ui-scale" ? String(scale) : "" }),
    });
    const all = () => { const walk = node => [node, ...node.children.flatMap(walk)]; return walk(dom.byId("appearance-studio")); };
    dom.dispatch(all().find(node => node.tagName === "BUTTON" && node.textContent === label), { type: "click", bubbles: true });
    return all().find(node => node.dataset.as === "preview-content").style.getPropertyValue("--preview-density");
  };
  const AUTO = "480px", ROOMY = "1px", TIGHT = "99999px";   // what css/overlays.css computes for each choice
  const row = (label, win) => [AUTO, ROOMY, TIGHT].map(compactAt => spacing(label, { ...win, compactAt }));
  assert.deepEqual(row("TRACK SELECTOR", { height: 1117 }), ["1", "1", ".7"], "a tall window: only TIGHT is compact");
  assert.deepEqual(row("CAREER", { height: 420 }), [".7", "1", ".7"], "a short window: ROOMY lifts it");
  assert.deepEqual(row("GARAGE", { height: 393, scale: 0.7 }), ["1", "1", ".7"], "UI SIZE 70 % gives the sheet more room");
  assert.equal(spacing("DATA HUB", { height: 393, compactAt: TIGHT }), "1", "a screen with no DENSITY knob never tightens");
});

test("every spacing rule of the preview card reads --preview-density (#15556)", async () => {
  const { cssRules } = await import("../helpers/css-rules.mjs");
  const spaced = cssRules(fs.readFileSync(new URL("../../css/appearance-studio.css", import.meta.url), "utf8"))
    .filter(({ selector }) => /preview-(content|door)"\](?: h3| p)?$/.test(selector))
    .flatMap(({ selector, decls }) => [...decls].filter(([prop]) => /^(padding|margin)/.test(prop)).map(([prop, value]) => `${selector} ${prop}: ${value?.value ?? value}`));
  assert.ok(spaced.length >= 8, `found ${spaced.length} spacing declarations`);
  assert.deepEqual(spaced.filter(d => !d.includes("var(--preview-density, 1)")), []);
});

test("Home menu is standard until chosen, and looks saved before it leave it alone (#16462)", () => {
  assert.equal(load().studio.homeMenu(), "classic");
  assert.equal(load({ homeMenu: "sideways" }).studio.homeMenu(), "classic");
  const { studio, body, values } = load({ homeMenu: "grouped" });
  assert.equal(studio.homeMenu(), "grouped");
  const old = plain(studio.snapshot()); delete old.homeMenu;
  for (const clean of [studio.normalizeProfiles, body.normalizeProfiles])
    assert.equal("homeMenu" in clean([{ id: "old", name: "Old", values: old }])[0].values, false, "an old look does not claim Standard");
  for (const { id } of body.PRESETS) { assert.equal(studio.applyPreset(id), true); assert.equal(values.homeMenu, "grouped", id + " keeps the Home order"); }
  studio.reset("home"); assert.equal(studio.homeMenu(), "classic", "Home's own reset covers it");
});

test("Pause menu is standard until chosen, and looks saved before it leave it alone (#16675)", () => {
  assert.equal(load().studio.snapshot().pauseMenu, "standard");
  assert.equal(load({ pauseMenu: "sideways" }).studio.snapshot().pauseMenu, "standard");
  const { studio, body, values } = load({ pauseMenu: "grouped" });
  assert.equal(studio.snapshot().pauseMenu, "grouped");
  const old = plain(studio.snapshot()); delete old.pauseMenu;
  for (const clean of [studio.normalizeProfiles, body.normalizeProfiles])
    assert.equal("pauseMenu" in clean([{ id: "old", name: "Old", values: old }])[0].values, false, "an old look does not claim Standard");
  for (const { id } of body.PRESETS) { assert.equal(studio.applyPreset(id), true); assert.equal(values.pauseMenu, "grouped", id + " keeps the Pause order"); }
  studio.reset("pause"); assert.equal(studio.snapshot().pauseMenu, "standard", "Pause's own reset covers it");
});
