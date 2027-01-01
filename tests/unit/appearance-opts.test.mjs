/* appearance-opts — Settings › APPEARANCE theme + dual accents.
 * Mirrors tests/unit/driving-line-opts.test.mjs: load the real module over a
 * stub store / SettingRow and assert eval-time apply + store round-trips,
 * swatch/hex UI, contrast ink, SYSTEM theme, and the tokens.css contract.
 *
 * Run: node --test tests/unit/appearance-opts.test.mjs */
import { readCssSource } from "../helpers/css-source.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { cssRules } from "../helpers/css-rules.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";

import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
const SRC = fs.readFileSync(path.join(ROOT, "js/ui/appearance-opts.js"), "utf8").replace(/^const\b/gm, "var");
// The real CvdPalette.srgbToLinear (manifest loads cvd-palette first; its other members stay absent here) (#7444).
const CVD_LIN = (() => {
  const c = vm.createContext({ Math, Number, String });
  vm.runInContext(fs.readFileSync(new URL("../../js/ui/cvd-palette.js", import.meta.url), "utf8").replace(/^const\b/gm, "var"), c, { filename: absSrc("js/ui/cvd-palette.js") });
  return Object.freeze({ srgbToLinear: c.CvdPalette.srgbToLinear });
})();
// The real Teams table and its one on-screen colour (#16624): the TEAM accent is Teams.ink, not the body paint.
const TEAMS = (() => {
  const ctx = vm.createContext({});
  for (const f of ["js/core/mat4.js", "js/data/teams.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  return vm.runInContext("Teams", ctx);
})();
const SHELL = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const TOKENS = fs.readFileSync(path.join(ROOT, "css/tokens.css"), "utf8");
const EXPORT = fs.readFileSync(path.join(ROOT, "js/ui/settings-export.js"), "utf8");
const COMPONENTS = readCssSource("css/components.css");

function load({
  cvdSet = null,
  stored = {},
  readyState = "complete",
  team = "mclaren",
  preferLight = false,
  ink = { text: "#f6f6f9", bg: "#0c0c14" },
} = {}) {
  const rows = new Map();
  const written = {};
  const style = new Map();
  const dataset = {};
  const els = new Map();
  const mqListeners = [];
  const mq = { light: preferLight };                       // the OS colour scheme, flippable mid-test
  const tokens = { ...ink };                                // what getComputedStyle reads for --text / --bg

  function makeEl(id) {
    const listeners = {};
    const children = [];
    const el = {
      id,
      hidden: false,
      value: "#e10600",
      dataset: {},
      className: "",
      title: "",
      children,
      style: {
        setProperty: (k, v) => style.set(id + "|" + k, v),
        removeProperty: (k) => { style.delete(id + "|" + k); },
        getPropertyValue: (k) => style.get(id + "|" + k) || "",
      },
      addEventListener(type, fn) {
        (listeners[type] || (listeners[type] = [])).push(fn);
      },
      setAttribute(k, v) {
        if (k.startsWith("data-")) el.dataset[k.slice(5)] = v;
        else el["_" + k] = String(v);
      },
      getAttribute(k) {
        if (k.startsWith("data-")) return el.dataset[k.slice(5)] || null;
        return el["_" + k] || null;
      },
      appendChild(child) {
        children.push(child);
        child.parentNode = el;
        return child;
      },
      focus() { sb.document.activeElement = el; },
      click() { el._emit("click"); },
      insertBefore(child, ref) {
        const i = ref ? children.indexOf(ref) : -1;
        if (i < 0) children.push(child);
        else children.splice(i, 0, child);
        child.parentNode = el;
        return child;
      },
      get nextElementSibling() {
        if (!el.parentNode || !el.parentNode.children) return null;
        const sibs = el.parentNode.children;
        const i = sibs.indexOf(el);
        return i >= 0 && i + 1 < sibs.length ? sibs[i + 1] : null;
      },
      get nextSibling() { return el.nextElementSibling; },
      get tagName() { return el._tagName || "DIV"; },
      set tagName(v) { el._tagName = v; },
      querySelectorAll(sel) {
        if (sel === ".pm-accent-chip") return children.filter((c) => String(c.className).includes("pm-accent-chip"));
        return [];
      },
      _emit(type, event = {}) {
        for (const fn of listeners[type] || []) fn(event);
      },
    };
    // Per-element style map for chips uses a namespace; root uses bare keys.
    if (id === "documentElement") {
      el.style = {
        setProperty: (k, v) => style.set(k, v),
        removeProperty: (k) => { style.delete(k); },
        getPropertyValue: (k) => style.get(k) || "",
      };
    }
    return el;
  }

  const byId = (id) => {
    if (els.has(id)) return els.get(id);
    const el = makeEl(id);
    els.set(id, el);
    return el;
  };

  // Shared parent so AppearanceOpts can insertBefore the CVD row after contrast.
  const panel = makeEl("pm-panel-appearance");
  panel.appendChild = function (child) {
    panel.children.push(child);
    child.parentNode = panel;
    return child;
  };
  panel.insertBefore = function (child, ref) {
    const i = ref ? panel.children.indexOf(ref) : -1;
    if (i < 0) panel.children.push(child);
    else panel.children.splice(i, 0, child);
    child.parentNode = panel;
    return child;
  };
  const contrast = byId("pm-contrast");
  const contrastHelp = byId("pm-contrast-help");
  contrastHelp.tagName = "P";
  contrastHelp.id = "pm-contrast-help";
  panel.appendChild(contrast);
  panel.appendChild(contrastHelp);

  const documentElement = makeEl("documentElement");
  Object.assign(documentElement, {
    dataset,
    getAttribute: (k) => (k.startsWith("data-") ? dataset[k.slice(5)] : null),
    setAttribute: (k, v) => { if (k.startsWith("data-")) dataset[k.slice(5)] = v; },
    removeAttribute: (k) => { if (k.startsWith("data-")) delete dataset[k.slice(5)]; },
  });
  // Root style writes go to the shared style Map (bare keys).
  documentElement.style = {
    setProperty: (k, v) => style.set(k, v),
    removeProperty: (k) => { style.delete(k); },
    getPropertyValue: (k) => style.get(k) || "",
  };
  if (team) dataset.team = team;

  const created = [];
  const sets = [];
  const sb = {
    Math, console, Object, Array, JSON, String, Number, parseInt,
    GameStore: { store: {
      get: (k, d) => (k in stored ? stored[k] : d),
      set: (k, v) => { written[k] = v; stored[k] = v; sets.push(k); },
    } },
    SettingRow: {
      wire: (id, spec) => rows.set(id, spec),
      labels: (vals) => vals.map((v) => [v, v.toUpperCase()]),
      paint: (id, value) => { rows.get(id) && (rows.get(id)._painted = value); },
      build(id, labelText, values) {
        const row = makeEl(id);
        row.id = id;
        row.className = "set-row";
        const label = makeEl(id + "-label");
        label.id = id + "-label";
        label.className = "tune-label";
        label.textContent = labelText;
        const ctl = makeEl(id + "-ctl");
        const prev = makeEl(id + "-prev");
        prev.tagName = "BUTTON";
        prev.setAttribute("data-step", "-1");
        const sel = makeEl(id + "-sel");
        sel.tagName = "SELECT";
        const next = makeEl(id + "-next");
        next.tagName = "BUTTON";
        next.setAttribute("data-step", "1");
        ctl.appendChild(prev); ctl.appendChild(sel); ctl.appendChild(next);
        row.appendChild(label); row.appendChild(ctl);
        els.set(id, row);
        return { row, label, sel, prev, next };
      },
    },
    Teams: TEAMS,
    document: {
      readyState,
      documentElement,
      activeElement: null,
      getElementById: byId,
      createElement(tag) {
        const el = makeEl("created-" + created.length);
        el.tagName = String(tag).toUpperCase();
        created.push(el);
        return el;
      },
      addEventListener() {},
      _handlers: {},
    },
    getComputedStyle: () => ({
      getPropertyValue: (p) => {
        if (p === "--text") return tokens.text;
        if (p === "--bg") return tokens.bg;
        return "";
      },
    }),
  };
  sb.window = sb;
  sb.CvdPalette = cvdSet ? Object.freeze({ ...CVD_LIN, set: cvdSet }) : CVD_LIN;
  sb.window.matchMedia = (q) => ({
    matches: mq.light && String(q).includes("light"),
    media: q,
    addEventListener(_t, fn) { mqListeners.push(fn); },
    addListener(fn) { mqListeners.push(fn); },
    removeEventListener() {},
    removeListener() {},
    _fire() { for (const fn of mqListeners) fn(); },
  });
  const ctx = vm.createContext(sb);
  seedDom(ctx);   // theme / accent / text tokens go through Dom.oneOf at eval
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/appearance-opts.js") });
  return {
    M: vm.runInContext("AppearanceOpts", ctx),
    rows, written, sets, style, dataset, stored, byId, created, mqListeners, document: sb.document, mq, tokens,
    fireMq: () => { for (const fn of mqListeners) fn(); },
  };
}

test("shell carries Appearance door, panel, swatches and hex fields", () => {
  assert.ok(SHELL.includes('id="pm-open-appearance"'));
  assert.ok(SHELL.includes('id="pm-panel-appearance"'));
  assert.ok(SHELL.includes('id="pm-menuaccent-swatches"'));
  assert.ok(SHELL.includes('id="pm-hudaccent-swatches"'));
  for (const id of ["pm-uitheme", "pm-menuaccent", "pm-hudaccent"]) {
    assert.ok(SHELL.includes(`id="${id}"`), id);
    assert.ok(SHELL.includes(`id="${id}-sel"`), id + "-sel");
  }
  assert.ok(SHELL.includes('id="pm-menuaccent-hex"'));
  assert.ok(SHELL.includes('id="pm-hudaccent-hex"'));
  assert.ok(SHELL.includes('id="pm-menuaccent-hextext"'));
  assert.ok(SHELL.includes('id="pm-hudaccent-hextext"'));
  assert.ok(COMPONENTS.includes(".pm-accent-swatches"));
  assert.ok(COMPONENTS.includes(".pm-accent-hextext"));
});

test("defaults apply at eval: dark / ember / team data attrs", () => {
  const { M, dataset, rows } = load({ readyState: "loading" });
  assert.equal(rows.size, 0, "UI not wired while loading");
  assert.equal(M.theme(), "dark");
  assert.equal(M.menuAccent(), "ember");
  assert.equal(M.hudAccent(), "team");
  assert.equal(M.hudUsesTeam(), true);
  assert.equal(dataset.uiTheme, "dark");
  assert.equal(dataset.menuAccent, "ember");
  assert.equal(dataset.hudAccent, "team");
});

test("APP ICON accepts CLASSIC and sets A-F, rejects the rest, and persists", () => {
  const { M, written } = load();
  assert.equal(M.appIcon(), "default");
  assert.equal(M.setAppIcon("C"), "C"); assert.equal(written.appIcon, "C");
  assert.equal(M.setAppIcon("Z"), "default"); assert.equal(written.appIcon, "default");
  assert.equal(M.ICON_SETS.map((r) => r[0]).join(), "default,A,B,C,D,E,F");
  assert.equal(load({ stored: { appIcon: "E" } }).M.appIcon(), "E");
});

test("a studio snapshot without appIcon keeps the chosen APP ICON (#5059)", () => {
  const { M, written, rows } = load({ stored: { appIcon: "E" } });
  M.restore({ uiTheme: "light", menuAccent: "cyan" });                 // the studio's VISUAL_KEYS carry no appIcon
  assert.equal(M.appIcon(), "E");
  assert.equal(rows.get("pm-appicon")._painted, "E");
  assert.deepEqual(written, {});
  M.restore({ appIcon: "B" }); assert.equal(M.appIcon(), "B", "an explicit appIcon still restores");
});

test("profile restore updates live appearance caches and rows without another persistence batch", () => {
  const { M, written, dataset, rows } = load();
  M.restore({ uiTheme: "light", menuAccent: "cyan", hudAccent: "violet", menuAccentHex: "#ffffff", hudAccentHex: "#123456",
    textSize: "large", uiContrast: "high", cvdMode: "deutan", speedUnits: "mph", menuHelp: "off" });
  assert.equal(M.theme(), "light"); assert.equal(M.menuAccent(), "cyan"); assert.equal(M.hudAccent(), "violet");
  assert.equal(dataset.uiContrast, "high"); assert.equal(dataset.menuHelp, "off"); assert.equal(M.speed(287), 178);
  assert.equal(M.cvdMode(), "deutan"); assert.equal(dataset.cvd, "deutan");
  assert.equal(rows.get("pm-cvd").read(), "deutan"); assert.equal(rows.get("pm-cvd")._painted, "deutan");
  assert.equal(rows.get("pm-uitheme").read(), "light"); assert.deepEqual(written, {});
  M.restore({ cvdMode: "invalid" });
  assert.equal(M.cvdMode(), "off"); assert.equal(dataset.cvd, undefined);
  assert.equal(rows.get("pm-cvd")._painted, "off"); assert.deepEqual(written, {});
});

test("menu custom colours receive the same safe ink selection as swatches", () => {
  const { M, style } = load(); M.setMenuHex("#ffffff");
  assert.equal(style.get("--menu-accent-ink"), "var(--bg)"); M.setMenuHex("#101010");
  assert.equal(style.get("--menu-accent-ink"), "var(--text)");
});

test("setTheme persists and stamps data-ui-theme", () => {
  const { M, written, dataset } = load();
  M.setTheme("light");
  assert.equal(written.uiTheme, "light");
  assert.equal(dataset.uiTheme, "light");
});

test("Endurance and Drafting write only the theme while retaining cockpit and comfort choices", () => {
  for (const theme of ["endurance", "drafting"]) {
    const { M, written, dataset } = load();
    M.setTheme(theme);
    assert.equal(dataset.uiTheme, theme);
    assert.deepEqual(written, { uiTheme: theme });
  }
});

test("SYSTEM theme stamps data-ui-theme and re-applies on matchMedia change", () => {
  const { M, dataset, fireMq, written } = load({ preferLight: true });
  M.setTheme("system");
  assert.equal(written.uiTheme, "system");
  assert.equal(dataset.uiTheme, "system");
  // Listener is registered; firing it must not throw and must keep SYSTEM stamped.
  fireMq();
  assert.equal(dataset.uiTheme, "system");
});

test("named menu preset stores and leaves --red to CSS", () => {
  const { M, written, dataset, style } = load();
  M.setMenuAccent("cyan");
  assert.equal(written.menuAccent, "cyan");
  assert.equal(dataset.menuAccent, "cyan");
  assert.equal(style.has("--red"), false);
});

test("custom menu accent writes inline --red and reveals the well", () => {
  const { M, written, style, byId } = load();
  M.setMenuHex("#112233");
  assert.equal(written.menuAccent, "custom");
  assert.equal(written.menuAccentHex, "#112233");
  assert.equal(style.get("--red"), "#112233");
  assert.equal(byId("pm-menuaccent-custom").hidden, false);
  assert.equal(byId("pm-menuaccent-hextext").value, "#112233");
});

test("leaving CUSTOM hides the well again", () => {
  const { M, byId } = load();
  M.setMenuHex("#abcdef");
  assert.equal(byId("pm-menuaccent-custom").hidden, false);
  M.setMenuAccent("brand");
  assert.equal(byId("pm-menuaccent-custom").hidden, true);
});

test("HUD brand points --accent at var(--red)", () => {
  const { M, style } = load();
  M.setHudAccent("brand");
  assert.equal(M.hudUsesTeam(), false);
  assert.equal(style.get("--accent"), "var(--red)");
});

test("menu TEAM writes a concrete team hex into --red", () => {
  const { M, style, dataset } = load({ team: "mclaren" });
  M.setMenuAccent("team");
  assert.equal(dataset.menuAccent, "team");
  assert.equal(style.get("--red"), "#ff8000"); // 1,0.5,0
});

test("menu TEAM uses Teams.ink: a dark body never makes a near-black accent (#16624)", () => {
  for (const [team, want] of [["mercedes", "#00b4ab"], ["williams", "#6e92ff"], ["redbull", "#436dbf"], ["astonmartin", "#337a72"]]) {
    const { M, style } = load({ team });
    M.setMenuAccent("team");
    assert.equal(style.get("--red"), want, team);
  }
});

test("HUD TEAM clears inline --accent so data-team owns it", () => {
  const { M, style } = load();
  M.setHudAccent("cyan");
  assert.equal(style.get("--accent"), "#00a3e0");
  M.setHudAccent("team");
  assert.equal(M.hudUsesTeam(), true);
  assert.equal(style.has("--accent"), false);
  assert.equal(style.has("--accent-ink"), false);
});

test("high-contrast timing digits only need a light backing for dark ink", () => {
  const { M } = load();
  assert.equal(M.needsLightHudPlate("#000000"), true);
  assert.equal(M.needsLightHudPlate("#ffffff"), false);
});

test("pickInk chooses --bg on a light custom HUD accent (dark theme)", () => {
  const { M, style } = load();
  M.setHudHex("#ffff00");
  assert.equal(style.get("--accent"), "#ffff00");
  assert.equal(style.get("--accent-ink"), "var(--bg)");
});

// Bug hunt 2 H18: themeInkPair cached on data-ui-theme / contrast / html class, none of which
// change when the OS flips under theme "system" (the attribute reads "system" both ways), so
// the accent ink stayed picked against the old scheme's --text / --bg.
test("SYSTEM theme: an OS colour-scheme flip re-reads --text/--bg for the accent ink", () => {
  const { M, style, fireMq, mq, tokens } = load();
  M.setTheme("system");
  M.setHudHex("#ffff00");
  assert.equal(style.get("--accent-ink"), "var(--bg)", "dark OS: yellow takes the dark --bg ink");
  mq.light = true; tokens.text = "#111118"; tokens.bg = "#ffffff";   // the OS goes light; CSS re-resolves the tokens
  fireMq();
  assert.equal(style.get("--accent-ink"), "var(--text)", "light OS: the dark --text now contrasts best");
});

test("pickInk chooses --text on a dark custom HUD accent", () => {
  const { M, style } = load();
  M.setHudHex("#112233");
  assert.equal(style.get("--accent-ink"), "var(--text)");
});

test("garbage theme / accent / hex values fall back or keep prior", () => {
  const { M, dataset, style } = load();
  assert.equal(M.setTheme("nope"), "dark");
  assert.equal(dataset.uiTheme, "dark");
  assert.equal(M.setMenuAccent("neon"), "ember");
  M.setMenuHex("#112233");
  assert.equal(M.setMenuHex("#abc"), "#112233", "short hex rejected");
  assert.equal(M.setMenuHex("zz"), "#112233");
  assert.equal(style.get("--red"), "#112233");
});

test("bad store values at load fall to shipped defaults", () => {
  const { M, dataset } = load({
    stored: { uiTheme: "neon", menuAccent: "x", hudAccent: "", menuAccentHex: "#gg", hudAccentHex: "1" },
  });
  assert.equal(M.theme(), "dark");
  assert.equal(M.menuAccent(), "ember");
  assert.equal(M.hudAccent(), "team");
  assert.equal(M.menuHex(), "#e10600");
  assert.equal(dataset.uiTheme, "dark");
});

test("DOM ready wires SettingRows and builds both swatch rows", () => {
  const { rows, byId } = load({ readyState: "complete" });
  assert.deepEqual([...rows.keys()].sort(), ["pm-appicon", "pm-contrast", "pm-cvd", "pm-helptext", "pm-hudaccent", "pm-menuaccent", "pm-textsize", "pm-uitheme", "pm-units"]);
  const menuChips = byId("pm-menuaccent-swatches").children;
  const hudChips = byId("pm-hudaccent-swatches").children;
  assert.equal(menuChips.length, 8);
  assert.equal(hudChips.length, 8);
  assert.equal(menuChips.filter((c) => c.getAttribute("aria-selected") === "true").map((c) => c.dataset.accent).join(), "ember");
  assert.equal(hudChips.filter((c) => c.getAttribute("aria-selected") === "true").map((c) => c.dataset.accent).join(), "team");
});

test("swatch click selects the accent", () => {
  const { M, byId, written } = load();
  const cyan = byId("pm-menuaccent-swatches").children.find((c) => c.dataset.accent === "cyan");
  assert.ok(cyan);
  cyan._emit("click");
  assert.equal(written.menuAccent, "cyan");
  assert.equal(M.menuAccent(), "cyan");
  assert.equal(cyan.getAttribute("aria-selected"), "true");
});

test("each accent list has one tab stop and keyboard focus selects only that list", () => {
  const { M, byId, written, document } = load();
  const menu = byId("pm-menuaccent-swatches").children, hud = byId("pm-hudaccent-swatches").children;
  const current = chips => chips.filter(chip => chip.tabIndex === 0);
  // Shipped menu accent is ember (index 2); HUD stays team (index 1).
  assert.deepEqual(current(menu).map(chip => chip.dataset.accent), ["ember"]);
  assert.deepEqual(current(hud).map(chip => chip.dataset.accent), ["team"]);
  const key = (name, expected, chips) => {
    let prevented = false, stopped = false;
    document.activeElement._emit("keydown", { key: name, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
    assert.equal(prevented, true); assert.equal(stopped, true);
    assert.equal(document.activeElement.dataset.accent, expected);
    assert.deepEqual(current(chips), [document.activeElement]);
    assert.deepEqual(chips.filter(chip => chip.getAttribute("aria-selected") === "true"), [document.activeElement]);
  };
  menu[2].focus();
  key("ArrowRight", "amber", menu); key("ArrowDown", "cyan", menu);
  key("ArrowLeft", "amber", menu); key("ArrowUp", "ember", menu);
  key("ArrowUp", "team", menu); key("End", "custom", menu); key("ArrowDown", "brand", menu); key("ArrowUp", "custom", menu);
  key("Home", "brand", menu);
  assert.equal(M.hudAccent(), "team"); assert.equal(written.hudAccent, undefined);
  hud[1].focus(); key("End", "custom", hud); key("Home", "brand", hud);
  assert.equal(M.menuAccent(), "brand"); assert.equal(M.hudAccent(), "brand");
});

test("swatches leave Tab and modified shortcuts alone; pointer choice and restoration maintain focus ownership", () => {
  const { M, byId, document } = load();
  const menu = byId("pm-menuaccent-swatches").children, hud = byId("pm-hudaccent-swatches").children;
  const ember = menu[2];
  ember.focus();
  for (const event of [{ key: "Tab" }, { key: "ArrowUp", isTrusted: false }, { key: "ArrowDown", isTrusted: false },
    { key: "ArrowRight", ctrlKey: true }, { key: "End", altKey: true },
    { key: "Home", metaKey: true }, { key: "ArrowDown", defaultPrevented: true }]) {
    ember._emit("keydown", { ...event, preventDefault() { assert.fail("unowned key was consumed"); }, stopPropagation() { assert.fail("unowned key was stopped"); } });
    assert.equal(document.activeElement, ember); assert.equal(M.menuAccent(), "ember");
  }
  ember._emit("keydown", { key: "ArrowRight", isTrusted: false, preventDefault() {}, stopPropagation() {} });
  assert.equal(document.activeElement, menu[3]); assert.equal(M.menuAccent(), "amber", "pad Right selects the next accent");
  menu[4].click(); assert.equal(document.activeElement, menu[4]); assert.equal(M.menuAccent(), "cyan");
  M.restore({ menuAccent: "violet", hudAccent: "lime", menuAccentHex: "#abcdef", hudAccentHex: "#123456" });
  assert.equal(document.activeElement, menu[5]); assert.equal(menu[5].tabIndex, 0); assert.equal(hud[6].tabIndex, 0);
  M.setTheme("light"); assert.equal(document.activeElement, menu[5]);
  const hex = byId("pm-menuaccent-hextext"); hex.focus(); hex.value = "#00ffaa"; hex._emit("input");
  assert.equal(document.activeElement, hex); assert.equal(menu[7].tabIndex, 0); assert.equal(M.menuHex(), "#00ffaa");
  M.restore({ menuAccent: "team", hudAccent: "custom", hudAccentHex: "#123456" });
  assert.equal(document.activeElement, hex); assert.equal(menu[1].tabIndex, 0); assert.equal(hud[7].tabIndex, 0);
  assert.equal(M.hudHex(), "#123456");
});

test("hex text field accepts a full #rrggbb and rejects junk", () => {
  const { M, byId, written } = load();
  M.setMenuAccent("custom");
  const tx = byId("pm-menuaccent-hextext");
  tx.value = "#00ffaa";
  tx._emit("input");
  assert.equal(written.menuAccentHex, "#00ffaa");
  assert.equal(M.menuHex(), "#00ffaa");
  tx.value = "nope";
  tx._emit("input");
  assert.equal(M.menuHex(), "#00ffaa");
});

test("appearance keys are registered for settings export/import", () => {
  const appearanceKeys = ["uiTheme", "menuAccent", "hudAccent", "menuAccentHex", "hudAccentHex", "cvdMode", "textSize"];
  assert.equal(appearanceKeys.length, 7, "the table of appearance export keys must stay complete");
  for (const k of appearanceKeys) {
    assert.match(EXPORT, new RegExp(`k:\\s*"${k}"[\\s\\S]*?group:\\s*"appearance"`),
      `settings-export must carry ${k} in the appearance group`);
  }
});

test("tokens.css defines every named menu preset AppearanceOpts ships", () => {
  const { M } = load({ readyState: "loading" });
  for (const id of M.CSS_MENU_PRESETS) {
    assert.ok(TOKENS.includes(`data-menu-accent="${id}"`),
      `css/tokens.css missing :root[data-menu-accent="${id}"]`);
    assert.ok(M.PRESET_HEX[id], `PRESET_HEX missing ${id}`);
  }
  for (const id of Object.keys(M.PRESET_HEX)) {
    if (id === "brand") continue; // brand is the cascade default, no data-attr rule
    if (M.CSS_MENU_PRESETS.includes(id)) continue;
    assert.fail(`PRESET_HEX has ${id} but CSS_MENU_PRESETS does not — keep them lockstep`);
  }
});

test("forced-colors opts the appearance chips out with the swatch family", () => {
  assert.match(TOKENS, /\.pm-accent-chip/);
  assert.match(TOKENS, /forced-color-adjust:\s*none/);
});

test("READABILITY: text size, high contrast and speed units persist and apply", () => {
  const { M, dataset, written } = load();
  assert.equal(M.textSize(), "normal");
  assert.equal(dataset.textSize, undefined);
  assert.equal(dataset.uiContrast, undefined);
  M.setTextSize("larger");
  assert.equal(written.textSize, "larger");
  assert.equal(dataset.textSize, "larger");
  M.setTextSize("huge");
  assert.equal(M.textSize(), "normal", "an unknown size falls back to shipped");
  M.setContrast("off");
  assert.equal(written.uiContrast, "off");
  assert.equal(dataset.uiContrast, undefined);
  M.setContrast("high");
  assert.equal(dataset.uiContrast, "high");
});

test("SPEED UNITS is display-only: km/h by default, mph converts and rounds", () => {
  const { M } = load();
  assert.equal(M.units(), "kmh");
  assert.equal(M.speed(287.4), 287);
  assert.equal(M.unitLabel(), "KM/H");
  M.setUnits("mph");
  assert.equal(M.speed(287.4), 179, "287.4 km/h = 178.6 mph");
  assert.equal(M.speed(0), 0);
  assert.equal(M.unitLabel(), "MPH");
  const { M: M2 } = load({ stored: { speedUnits: "mph", textSize: "large", uiContrast: "high" } });
  assert.equal(M2.units(), "mph");
  assert.equal(M2.textSize(), "large");
  assert.equal(M2.contrast(), "high");
});

test("tokens.css defines both text sizes and the high-contrast block", () => {
  for (const sel of ['[data-text-size="large"]', '[data-text-size="larger"]', '[data-ui-contrast="high"]'])
    assert.ok(TOKENS.includes(":root" + sel), sel);
  for (const id of ["pm-textsize", "pm-contrast", "pm-units"]) assert.ok(SHELL.includes(`id="${id}-sel"`), id);
});

// TEXT SIZE × UI SIZE (#5586). Menus zoom by --ui-scale, so painted px = the rung's own px × ui. The floor blocks
// cascade over the bare rungs; resolve the last :root / :root[data-text-size] write of each rung like the cascade.
test("every TEXT SIZE rung paints >= 12 px and LARGER >= LARGE >= NORMAL at every UI SIZE (exact painted px)", () => {
  const RUNGS = ["--fs-micro", "--fs-2", "--fs-3", "--fs-4", "--fs-5", "--fs-6"];
  const rules = cssRules(TOKENS).filter((r) => r.context.every((c) => c.startsWith("@layer")));
  const vars = (sel) => {
    const out = new Map();
    for (const r of rules) if (r.selector === ":root" || r.selector === sel) for (const [k, v] of r.decls) out.set(k, v);
    return out;
  };
  const evalPx = (expr, env, ui) => {
    let e = expr;
    for (let i = 0; i < 4 && /var\(--[\w-]+\)/.test(e); i++) e = e.replace(/var\((--[\w-]+)\)/g, (_, k) => env.get(k));
    e = e.replace(/var\(--ui-scale, 1\)/g, String(ui));
    e = e.replace(/calc\(([\d.]+)px \/ ([\d.]+)\)/g, (_, a, b) => `${a / b}px`);
    e = e.replace(/max\(([\d.]+)px, ([\d.]+)px\)/g, (_, a, b) => `${Math.max(+a, +b)}px`);
    const m = /^([\d.]+)px$/.exec(e);
    assert.ok(m, `${expr} resolved to ${e}`);
    return +m[1];
  };
  const presets = { normal: ":root", large: ':root[data-text-size="large"]', larger: ':root[data-text-size="larger"]' };
  const paint = (preset, ui) => {
    const env = vars(presets[preset]);
    return RUNGS.map((k) => Math.round(evalPx(env.get(k), env, ui) * ui * 100) / 100);
  };
  // painted px per rung [micro, 2, 3, 4, 5, 6]
  const EXPECT = {
    50: { normal: [12, 12, 12, 12, 12, 12], large: [12, 12, 12, 12, 12, 12], larger: [12, 12, 12, 12, 12, 13] },
    60: { normal: [12, 12, 12, 12, 12, 12], large: [12, 12, 12, 12, 12.6, 13.8], larger: [12, 12, 12.6, 13.2, 13.8, 15.6] },
    67: { normal: [12, 12, 12, 12, 12.06, 13.4], large: [12, 12, 12.06, 13.4, 14.07, 15.41], larger: [12.06, 13.4, 14.07, 14.74, 15.41, 17.42] },
    70: { normal: [12, 12, 12, 12, 12.6, 14], large: [12, 12, 12.6, 14, 14.7, 16.1], larger: [12.6, 14, 14.7, 15.4, 16.1, 18.2] },
    85: { normal: [12, 12.75, 13.6, 14.45, 15.3, 17], large: [13.6, 14.45, 15.3, 17, 17.85, 19.55], larger: [15.3, 17, 17.85, 18.7, 19.55, 22.1] },
    100: { normal: [14, 15, 16, 17, 18, 20], large: [16, 17, 18, 20, 21, 23], larger: [18, 20, 21, 22, 23, 26] },
  };
  for (const [pct, want] of Object.entries(EXPECT)) {
    const ui = pct / 100;
    const got = { normal: paint("normal", ui), large: paint("large", ui), larger: paint("larger", ui) };
    assert.deepEqual(got, want, `UI SIZE ${pct} %`);
    RUNGS.forEach((k, i) => {
      assert.ok(got.normal[i] >= 12, `${k} NORMAL at ${pct} % paints ${got.normal[i]} px`);
      assert.ok(got.large[i] >= got.normal[i] && got.larger[i] >= got.large[i], `${k} at ${pct} %: ${got.normal[i]} / ${got.large[i]} / ${got.larger[i]}`);
    });
  }
});

// ── HELP TEXT (READABILITY) ──────────────────────────────────────────────────

test("HELP TEXT: SHOW by default, HIDE stamps data-menu-help=off, garbage reads as SHOW", () => {
  const { M, dataset, written, rows } = load();
  assert.equal(M.help(), "on");
  assert.equal(dataset.menuHelp, undefined, "SHOW writes no attribute");
  assert.deepEqual(JSON.parse(JSON.stringify(rows.get("pm-helptext").values)), [["on", "SHOW"], ["off", "HIDE"]]);
  rows.get("pm-helptext").write("off");
  assert.equal(written.menuHelp, "off");
  assert.equal(dataset.menuHelp, "off");
  assert.equal(rows.get("pm-helptext")._painted, "off");
  M.setHelp("on");
  assert.equal(dataset.menuHelp, undefined);
  assert.equal(M.setHelp("maybe"), "on");
  assert.equal(load({ stored: { menuHelp: "off" } }).dataset.menuHelp, "off", "applied at eval");
  assert.equal(load({ stored: { menuHelp: 0 } }).M.help(), "on");
});

test("HELP TEXT: the inline boot stamp agrees with the module", () => {
  const m = SHELL.match(/<script>\s*\(function \(\) \{\s*\/\/ html\[data-motion\][\s\S]*?<\/script>/);
  assert.ok(m, "the inline first-paint script is in the shell");
  const body = m[0].replace(/^<script>/, "").replace(/<\/script>$/, "");
  for (const v of [undefined, "on", "off", "hide", 1]) {
    const ds = {};
    const ls = new Map(v === undefined ? [] : [["apex26.menuHelp", JSON.stringify(v)]]);
    vm.runInNewContext(body, {
      JSON, localStorage: makeStorage(ls),
      window: { matchMedia: () => ({ matches: false }) }, matchMedia: () => ({ matches: false }),
      document: { documentElement: { dataset: ds }, body: null },
    });
    const mod = load(v === undefined ? {} : { stored: { menuHelp: v } }).dataset.menuHelp;
    assert.equal(ds.menuHelp, mod, "menuHelp=" + JSON.stringify(v));
  }
});

test("HELP TEXT: CSS hides explanations in settings + race setup, never status lines or kept readouts", () => {
  assert.match(COMPONENTS, /:root\[data-menu-help="off"\] :is\(#pmsettings, #rs-body\) \.adv-help:not\(\[role="status"\]\):not\(\[aria-live\]\):not\(\[data-help="keep"\]\) \{ display: none; \}/);
  // The row is a .set-row, never an .adv-help, so HIDE can never hide the way back.
  for (const part of ["", "-label", "-prev", "-sel", "-next"]) assert.ok(SHELL.includes(`id="pm-helptext${part}"`), part);
  assert.match(SHELL, /<div id="pm-helptext" class="set-row"/);
  // Warnings, forecasts and readouts in the shell stay visible under HIDE.
  for (const id of ["pm-practice-state", "pm-pit-help", "pm-occlusion-note", "pm-drill-status", "pm-pit-estimate",
    "pm-stint-forecast", "pm-energy-forecast", "pm-coach-summary", "pm-connection", "pm-badges-summary", "pm-lap-report"]) {
    assert.match(SHELL, new RegExp(`<p id="${id}" class="adv-help" data-help="keep"`), id);
  }
  const pad = SHELL.slice(SHELL.indexOf('id="pm-phonepad-text"'), SHELL.indexOf('id="pm-phonepad-qr-wrap"'));
  assert.equal((pad.match(/class="adv-help" data-help="keep"/g) || []).length, 2, "#pm-phonepad-text's room-code lines");
  // JS-built ones.
  const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
  assert.match(read("js/ui/settings-export-body.js"), /note\.className = "adv-help";\s*note\.setAttribute\("data-help", "keep"\)/);
  assert.match(read("js/garage/setup-experiments.js"), /rakeOut\.id = "cs-rake-readout";[^\n]*setAttribute\("data-help", "keep"\)/);
  assert.match(read("js/ui/title-layout.js"), /id: "pm-tl-shape"[^\n]*"data-help": "keep"/);
  assert.match(EXPORT, /k:\s*"menuHelp"[^\n]*group:\s*"appearance"[^\n]*oneOf: \["on", "off"\]/);
});

test("one setCvdMode paints the CVD palette once (#7749)", () => {
  const seen = [];
  const { M } = load({ cvdSet: (m) => seen.push(m) });
  seen.length = 0;
  M.setCvdMode("deutan");
  assert.deepEqual(seen, ["deutan"]);
});

// #11305 H4: a colour-picker drag previews the accent in memory; the store and
// the full applyAll() wait for `change`, and a same-hex tick writes nothing.
test("colour picker drag ticks preview only; change commits once; same hex writes nothing", () => {
  const { M, byId, stored, sets, style } = load();
  M.setMenuHex("#112233");
  const color = byId("pm-menuaccent-hex");
  sets.length = 0;
  for (let i = 0; i < 10; i++) { color.value = "#112233"; color._emit("input"); }
  color._emit("change");
  assert.ok(sets.length <= 1, "10 same-hex ticks and their change write at most once: " + sets);
  sets.length = 0;
  for (const hex of ["#223344", "#334455", "#445566"]) { color.value = hex; color._emit("input"); }
  assert.equal(style.get("--red"), "#445566", "the drag previews the accent");
  assert.equal(M.menuHex(), "#445566");
  assert.deepEqual(sets, [], "drag ticks do not write the store");
  assert.equal(stored.menuAccentHex, "#112233");
  color._emit("change");
  assert.equal(stored.menuAccentHex, "#445566", "change commits the dragged hex");
  assert.ok(sets.length >= 1);
  sets.length = 0;
  color._emit("change");
  assert.deepEqual(sets, [], "a repeated change with nothing moved writes nothing");
  color.value = "#556677"; color._emit("input"); color._emit("blur");
  assert.equal(stored.menuAccentHex, "#556677", "a picker closed without change still commits on blur");
});

test("a drag from a preset accent flips to CUSTOM in the preview and commits on change", () => {
  const { M, byId, stored, sets } = load();
  M.setHudAccent("cyan");
  sets.length = 0;
  const color = byId("pm-hudaccent-hex");
  color.value = "#abcdef"; color._emit("input");
  assert.equal(M.hudAccent(), "custom");
  assert.equal(byId("pm-hudaccent-custom").hidden, false, "the CUSTOM well shows during the drag");
  assert.deepEqual(sets, []);
  color._emit("change");
  assert.equal(stored.hudAccent, "custom");
  assert.equal(stored.hudAccentHex, "#abcdef");
});

/* #14004 member 2: --menu-accent-ink is picked on the colour the label actually
   sits on, the light (0%) stop of --grad-primary, for every accent x theme. */
const INK_THEMES = {                                   // --text / --bg per theme (css/tokens.css)
  dark: ["#f6f6f9", "#0c0c14"], light: ["#14141c", "#f0f0f4"],
  endurance: ["#fbf8e9", "#081511"], drafting: ["#eef7ff", "#0b192b"],
};
test("the JS light stop mirrors tokens.css --red-fill and --grad-primary", () => {
  const decl = (k) => (TOKENS.split(k + ":")[1] || "").split(";")[0].replace(/\s+/g, " ").trim();
  assert.equal(decl("--red-fill"), "color-mix(in oklab, var(--red) 90%, #1a0008)");
  assert.equal(decl("--grad-primary").split(") 0%,")[0], "linear-gradient(135deg in oklab, color-mix(in oklab, var(--red-fill) 76%, #fff");
  const themed = Object.values(INK_THEMES).flat().filter((hex) => TOKENS.indexOf(hex) < 0);
  assert.deepEqual(themed, [], "theme --text/--bg moved: update INK_THEMES");
  // Reference: an independent Oklab colour-mix of ember (#ff4d1a) through the two mixes.
  const { M } = load();
  const got = M.gradLightStop("#ff4d1a"), want = [0.9461, 0.4715, 0.3616];
  got.forEach((c, i) => assert.ok(Math.abs(c - want[i]) < 1e-3, `ember light stop ${got} vs ${want}`));
});
test("menu accent ink clears 4.5:1 on the gradient's light stop for every accent x theme", () => {
  const hexOf = (t) => { const n = parseInt(t.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  const accents = ["ember", "amber", "cyan", "violet", "lime", "brand"];
  const bad = [];
  for (const [theme, [text, bg]] of Object.entries(INK_THEMES)) {
    const { M, style } = load({ stored: { uiTheme: theme }, ink: { text, bg } });
    for (const id of accents) {
      M.setMenuAccent(id);
      const ink = style.get("--menu-accent-ink");
      const inkRgb = hexOf(ink === "var(--text)" ? text : bg);
      const r = M.wcag(M.gradLightStop(M.PRESET_HEX[id]), inkRgb);
      if (!(r >= 4.5)) bad.push(`${theme}/${id}: ${ink} ${r.toFixed(2)}:1`);
    }
  }
  assert.deepEqual(bad, []);
});
test("Photo Studio's DONE is painted with that light stop, so its ink clears 4.5:1 on every accent too (#16012 R3)", () => {
  const css = fs.readFileSync(new URL("../../css/experience.css", import.meta.url), "utf8");
  const rule = (css.split("#pfe-actions #pfe-done {")[1] || "").split("}")[0];
  assert.match(rule, /background: color-mix\(in oklab, var\(--red-fill\) 76%, var\(--ink-on-accent\)\);/);
  assert.match(rule, /[^-]color: var\(--ink-on-red\);/);
  assert.match(TOKENS, /--ink-on-accent: #fff;/);
});
