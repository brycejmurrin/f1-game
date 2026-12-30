/* hud-tyres — cold/ok/hot temperature state painted on the compound letter. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedLog } from "../helpers/seed-log.mjs";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/hud-tyres.js"), "utf8");

function load(lang = "en", catalogue = {}) {
  const ctx = { console };
  vm.createContext(ctx); withI18n(ctx);
  ctx.I18n._installCatalog(lang, catalogue);
  vm.runInContext(SRC + "; this.HudTyres = HudTyres;", ctx);
  return ctx.HudTyres;
}

test("band: cold below window, hot above, ok inside", () => {
  const H = load();
  assert.equal(H.band(70, 90, 15), "cold");
  assert.equal(H.band(90, 90, 15), "ok");
  assert.equal(H.band(106, 90, 15), "hot");
});

// #10306 T2: tempGrip holds exactly 1.0 out to ±T_WINDOW, so the HUD must not paint a full-grip set
// cold or hot. The band edge is the same constant (TyreModel.T_WINDOW, carried as info().tempWindow).
test("band edges are the grip window: in-window at ±17 C, cold/hot past ±18 C, from TyreModel.T_WINDOW", () => {
  const H = load();
  const tctx = vm.createContext({ Math, console, Object, Array, Number, JSON, isFinite });
  seedLog(tctx); tctx.window = tctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js", "js/physics/tyre-model.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), tctx, { filename: absSrc(f) });
  const T = vm.runInContext("TyreModel", tctx), TT = T._t, W = T.T_WINDOW, opt = T.optTemp(0.88);
  assert.equal(W, 18, "the window this test pins");
  for (const d of [-17, 0, 17, -W, W]) {
    assert.equal(TT.tempGrip(opt + d, 0.88), 1, "full grip at " + d);
    assert.equal(H.state({ tempS: opt + d, tempOpt: opt, tempWindow: W }), "ok", "HUD ok at " + d);
  }
  for (const d of [-18.5, -25]) {
    assert.ok(TT.tempGrip(opt + d, 0.88) < 1);
    assert.equal(H.state({ tempS: opt + d, tempOpt: opt, tempWindow: W }), "cold", "HUD cold at " + d);
  }
  for (const d of [18.5, 25]) {
    assert.ok(TT.tempGrip(opt + d, 0.88) < 1);
    assert.equal(H.state({ tempS: opt + d, tempOpt: opt, tempWindow: W }), "hot", "HUD hot at " + d);
  }
  assert.equal(H.state({ tempS: opt + 17, tempOpt: opt }), "ok", "no tempWindow: the fallback is the same 18 C");
  assert.equal(H.state({ tempS: opt + 19, tempOpt: opt }), "hot");
});

test("state: reads TyreModel.info; missing temp reads ok", () => {
  const H = load();
  assert.equal(H.state({ tempS: 60, tempOpt: 90, tempWindow: 15 }), "cold");
  assert.equal(H.state({ tempS: 92, tempOpt: 90, tempWindow: 15 }), "ok");
  assert.equal(H.state({ tempS: 110, tempOpt: 90 }), "hot");
  assert.equal(H.state(null), "ok");
  assert.equal(H.state({ tempOpt: 90 }), "ok");
});

test("paint: writes data-temp on the tyre widget, no child nodes", () => {
  const H = load();
  const el = { dataset: {} };
  assert.equal(H.paint(el, { tempS: 60, tempOpt: 90, tempWindow: 15 }), true);
  assert.equal(el.dataset.temp, "cold");
  H.paint(el, { tempS: 110, tempOpt: 90, tempWindow: 15 });
  assert.equal(el.dataset.temp, "hot");
  assert.equal(H.paint(null, {}), false);
  assert.doesNotMatch(SRC, /createElement|appendChild/);
});



test("label: compound, heat, laps left in words; ok heat is silent", () => {
  const H = load();
  assert.equal(H.label("M", "cold", 5.2, 0.3), "Medium tyres, cold, about 5 laps left");
  assert.equal(H.label("S", "ok", 1, 0.9), "Soft tyres, about 1 lap left");
  assert.equal(H.label("H", "hot", null, 1.2), "Hard tyres, hot, worn out");
  assert.equal(H.label("W", "ok", null, 0), "Wet tyres");
});

test("compact plan leads with the pit action, while the chip speaks the full plan", () => {
  const H = load();
  const attrs = {};
  const el = { dataset: {}, setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] ?? null };
  const plan = { text: "PLAN 1-STOP · BOX L12 H", next: 12, code: "H", stops: 1 };
  assert.equal(H.compactPlan(plan), "BOX L12 · H");
  assert.equal(H.compactPlan({ ...plan, state: "soon" }), "BOX NEXT LAP");
  assert.equal(H.compactPlan({ ...plan, state: "now" }), "BOX NOW · H");
  assert.equal(H.compactPlan({ ...plan, state: "cheap", code: "" }), "BOX NOW");
  assert.equal(H.compactPlan({ ...plan, next: null }), "PLAN DONE");
  assert.equal(H.compactPlan({ ...plan, next: null, stops: 0 }), "NO STOP");
  H.paint(el, { tempS: 60, tempOpt: 90, tempWindow: 15 }, { code: "M", lapsLeft: 5, spent: 0.2, plan: plan.text });
  assert.equal(attrs["aria-label"], "Medium tyres, cold, about 5 laps left, PLAN 1-STOP · BOX L12 H");
});

test("compoundChip and paint: COLOURBLIND CUES stamps data-compound on the code chip", () => {
  const H = load();
  const chip = { dataset: {}, textContent: "SOFT" };
  const attrsOff = {};
  const el = {
    dataset: {}, querySelector: (sel) => (sel === "#hud-tyre-code" ? chip : null),
    setAttribute: (k, v) => { attrsOff[k] = v; },
    getAttribute: (k) => attrsOff[k] ?? null,
  };
  assert.equal(H.compoundChip("SOFT"), "SOFT");
  H.paint(el, { tempS: 90, tempOpt: 90, tempWindow: 15 }, { code: "SOFT", lapsLeft: 3, spent: 0.1 });
  assert.equal(chip.dataset.compound, undefined);

  const ctx = { console, A11yOpts: { cuesOn: () => true, compoundLetter: (n) => (n.indexOf("SOFT") === 0 ? "S" : "M") } };
  vm.createContext(ctx); withI18n(ctx);
  vm.runInContext(SRC + "; this.HudTyres = HudTyres;", ctx);
  const Hon = ctx.HudTyres;
  assert.equal(Hon.compoundChip("SOFT"), "S");
  const chip2 = { dataset: {}, textContent: "SOFT" };
  const attrs2 = {};
  const el2 = {
    dataset: {}, querySelector: () => chip2,
    setAttribute: (k, v) => { attrs2[k] = v; },
    getAttribute: (k) => attrs2[k] ?? null,
  };
  Hon.paint(el2, { tempS: 90, tempOpt: 90, tempWindow: 15 }, { code: "SOFT", spent: 0 });
  assert.equal(chip2.dataset.compound, "S");
  assert.equal(chip2.textContent, "S");
  ctx.A11yOpts.cuesOn = () => false;
  Hon.paint(el2, { tempS: 90, tempOpt: 90, tempWindow: 15 }, { code: "SOFT", spent: 0 });
  assert.equal(chip2.dataset.compound, undefined);
});

test("CSS: cold/hot carry a glyph after the letter, not colour alone", () => {
  const css = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");
  assert.match(css, /#hud-tyre\[data-temp="cold"\] #hud-tyre-code::after \{ content: "\\2744"/);
  assert.match(css, /#hud-tyre\[data-temp="hot"\] #hud-tyre-code::after \{ content: "\\25B2"/);
  assert.match(css, /:root\[data-cb-cues="on"\] #hud-tyre-code\[data-compound\]/);
  assert.match(css, /:root\[data-cb-cues="on"\] #hud-flag\[data-flag-cue\]/);
  assert.match(css, /:root\[data-cb-cues="on"\] \.sec-row\[data-sec-timing="session"\]/);
  const shell = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(shell, /<div id="hud-tyre" role="img" aria-label="Tyres" hidden>/);
});

test("module has no Tracks / curvature / kCur reads", () => {
  assert.doesNotMatch(SRC, /\bTracks\b/);
  assert.doesNotMatch(SRC, /\bcurvature\b/);
  assert.doesNotMatch(SRC, /\bkCur\b/);
});


test("label and painted accessibility name translate compound names while chip codes stay invariant", () => {
  const names = { soft: "Weich", medium: "Mittel", hard: "Hart", intermediate: "Intermediär", wet: "Regen" };
  const catalogue = Object.fromEntries(Object.entries(names).map(([key, value]) => ["hud.tyre.name." + key, value]));
  Object.assign(catalogue, { "hud.tyre.label": "{name}-Reifen", "hud.tyre.cold": "kalt",
    "hud.tyre.lapsLeft": "noch {n, plural, one {# Runde} other {# Runden}}" });
  const H = load("de", catalogue);
  for (const [code, name] of [["S", "Weich"], ["M", "Mittel"], ["H", "Hart"], ["I", "Intermediär"], ["W", "Regen"]]) {
    assert.equal(H.label(code, "ok", null, 0), name + "-Reifen");
    assert.equal(H.compoundChip(code), code, "model/display chip codes remain invariant");
  }
  const attrs = {}, el = { dataset: {}, getAttribute: key => attrs[key], setAttribute: (key, value) => { attrs[key] = value; } };
  H.paint(el, { tempS: 60, tempOpt: 90, tempWindow: 15 }, { code: "M", lapsLeft: 5, spent: .2 });
  assert.equal(attrs["aria-label"], "Mittel-Reifen, kalt, noch 5 Runden");
  assert.equal(el.dataset.temp, "cold", "CSS state tokens remain invariant");
});

test("paint memoizes the aria-label: same words skip label(), a change rebuilds it (#6752 row 5)", () => {
  const ctx = { console };
  vm.createContext(ctx); withI18n(ctx);
  let calls = 0;
  ctx.spy = () => { calls++; };
  vm.runInContext(SRC.replace("function label(", "function label(...a) { spy(); return label0(...a); }\n  function label0(") + "; this.HudTyres = HudTyres;", ctx, { filename: absSrc("js/ui/hud-tyres.js") });
  const H = ctx.HudTyres;
  const attrs = {};
  const el = { dataset: {}, setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] };
  const info = { tempS: 90, tempOpt: 90, tempWindow: 15 };
  H.paint(el, info, { code: "M", lapsLeft: 5.1, spent: 0.2 });
  const first = calls;
  assert.ok(first > 0);
  H.paint(el, info, { code: "M", lapsLeft: 4.9, spent: 0.25 });   // same spoken words
  assert.equal(calls, first, "unchanged words: label() not rebuilt");
  H.paint(el, info, { code: "M", lapsLeft: 2.2, spent: 0.5 });
  assert.equal(attrs["aria-label"], "Medium tyres, about 2 laps left");
  H.paint(el, { tempS: 60, tempOpt: 90, tempWindow: 15 }, { code: "M", lapsLeft: 2.2, spent: 0.5, plan: "BOX L12" });
  assert.equal(attrs["aria-label"], "Medium tyres, cold, about 2 laps left, BOX L12");
  // null laps is silent; a small value after it is "under a lap left" (not the same key)
  H.paint(el, info, { code: "S", lapsLeft: null, spent: 0 });
  assert.equal(attrs["aria-label"], "Soft tyres");
  H.paint(el, info, { code: "S", lapsLeft: 0.3, spent: 0 });
  assert.equal(attrs["aria-label"], "Soft tyres, under a lap left");
  // a language switch rebuilds the label for the same inputs
  ctx.I18n._installCatalog("de", { "hud.tyre.name.soft": "Weich", "hud.tyre.label": "{name}-Reifen" });
  H.paint(el, info, { code: "S", lapsLeft: 0.3, spent: 0 });
  assert.match(attrs["aria-label"], /^Weich-Reifen/);
});

// #13112 m1: the label inputs compare as scalars, so an unchanged 10 Hz tick writes nothing to the DOM.
test("paint: an unchanged tick does no DOM write", () => {
  const H = load();
  const writes = [];
  const chip = { dataset: {}, textContent: "M", isConnected: true };
  const attrs = {};
  const watch = (o, tag) => new Proxy(o, { set(t, k, v) { writes.push(tag + "." + String(k)); t[k] = v; return true; },
    deleteProperty(t, k) { writes.push(tag + " delete " + String(k)); delete t[k]; return true; } });
  chip.dataset = watch(chip.dataset, "chip.dataset");
  const el = { dataset: watch({}, "dataset"), querySelector: () => chip,
    setAttribute: (k, v) => { writes.push("attr " + k); attrs[k] = v; }, getAttribute: (k) => attrs[k] ?? null };
  const info = { tempS: 60, tempOpt: 90, tempWindow: 15 };
  H.paint(el, info, { code: "M", lapsLeft: 5.2, spent: 0.2, plan: "BOX L12" });
  assert.ok(writes.length > 0, "the first paint writes temp and the label");
  assert.equal(attrs["aria-label"], "Medium tyres, cold, about 5 laps left, BOX L12");
  writes.length = 0;
  for (let i = 0; i < 10; i++) H.paint(el, info, { code: "M", lapsLeft: 5.2 - i * 0.02, spent: 0.2 + i * 0.01, plan: "BOX L12" });
  assert.deepEqual(writes, [], "unchanged ticks: no DOM write");
  H.paint(el, info, { code: "M", lapsLeft: 5.2, spent: 0.2, plan: "BOX NOW" });
  assert.deepEqual(writes, ["attr aria-label"], "a changed plan rewrites the label only");
  writes.length = 0;
  H.paint(el, info, { code: "M", lapsLeft: NaN, spent: 0.2, plan: "BOX NOW" });
  writes.length = 0;
  H.paint(el, info, { code: "M", lapsLeft: NaN, spent: 0.2, plan: "BOX NOW" });
  assert.deepEqual(writes, [], "a NaN laps value keys stably, not as a change every tick");
});

// #15393: paint() and label() are tested above; this proves hud.js calls them.
test("#15393: a hud.js tick with a cold tyre marks and speaks it on #hud-tyre", async () => {
  const g = await createGame({ storage: { trackId: "monza", tyreWear: "real" } });
  try {
    assert.ok(await g.race("monza", "day", "dry", { laps: 5 }), "race starts");
    g.apex.go();
    g.step(5);
    assert.equal(g.G.tyres.on(), true, "tyre wear is on");
    const el = g.sandbox.document.getElementById("hud-tyre");
    g.G.player.tyreTs = 20;
    g.G.refreshHud(true);
    assert.equal(el.dataset.temp, "cold");
    assert.match(el.getAttribute("aria-label"), /tyres, cold/);
  } finally {
    g.close();
  }
});
