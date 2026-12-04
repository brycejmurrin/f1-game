// Settings schema tags (#7924 member 5; #7401 P7 = #6545 phase 2): SettingsDefaults carries the
// `perShape` and `hud` tags; LayoutPresets.SHAPE_KEYS and HudEnv (UiScale.envVars) derive from them, not hand lists.
// Behaviour pin: the derived lists equal the hand lists they replaced, key for key and in order.
// Run: node --test tests/unit/settings-schema-tags.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const ROOT = new URL("../../", import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, ROOT), "utf8");

// The hand lists as they stood before the tags (layout-presets.js SHAPE_KEYS; scale.js ENV_VARS from #8448).
const SHAPE_KEYS_BEFORE = ["uiScale", "hudScale", "hudBtnScale", "hudBtnOpacity", "hudPanelOpacity", "hudMetricsLayout", "hudMapVis", "hudGapsVis", "hudLayout",
  "pauseLayout", "pauseSide", "pauseDim", "lookPause", "lookDatahub", "lookSelect", "lookRace", "lookCareer", "lookGarage", "lookPopups", "lookDesigner"];
const ENV_VARS_BEFORE = { ui: "--ui-scale", hud: "--hud-scale", btn: "--hud-btn-scale" };

function load(files) {
  const ctx = vm.createContext({ console, Log: { info() {}, warn() {}, error() {} } });
  for (const f of files) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  return (expr) => vm.runInContext(expr, ctx, { filename: absSrc("tests/unit/settings-schema-tags.test.mjs") });
}

test("perShape: the tagged keys equal the old SHAPE_KEYS hand list, in order, frozen", () => {
  const ev = load(["js/data/settings-defaults.js"]);
  const keys = ev("SettingsDefaults.tagged('perShape')");
  assert.deepEqual([...keys], SHAPE_KEYS_BEFORE);
  assert.ok(Object.isFrozen(keys));
});

test("hud: the tagged keys map to the old HudEnv ENV_VARS (field -> css var), in order", () => {
  const ev = load(["js/data/settings-defaults.js"]);
  const keys = [...ev("SettingsDefaults.tagged('hud')")];
  assert.deepEqual(keys, ["uiScale", "hudScale", "hudBtnScale"]);
  const vars = Object.fromEntries(keys.map((k) => { const t = ev(`SettingsDefaults.tag(${JSON.stringify(k)}, 'hud')`); return [t.env, t.css]; }));
  assert.deepEqual(Object.entries(vars), Object.entries(ENV_VARS_BEFORE));
  assert.equal(ev("SettingsDefaults.tag('difficulty', 'hud')"), undefined);
  assert.equal(ev("SettingsDefaults.tag('nope', 'perShape')"), undefined);
});

test("every tagged key is a SettingsExport.SPEC key (the tags name real settings)", () => {
  const ev = load(["js/core/mat4.js", "js/core/save-schema-registry.js", "js/data/settings-defaults.js", "js/ui/settings-export.js"]);
  const spec = new Set(ev("SettingsExport.SPEC").map((r) => r.k));
  for (const tag of ["perShape", "hud"]) for (const k of ev(`SettingsDefaults.tagged('${tag}')`)) assert.ok(spec.has(k), `${tag} key ${k} is not in SettingsExport.SPEC`);
});

test("LayoutPresets.SHAPE_KEYS is the schema's perShape list", () => {
  const ev = load(["js/core/mat4.js", "js/data/settings-defaults.js", "js/ui/layout-presets.js"]);
  assert.deepEqual([...ev("LayoutPresets.SHAPE_KEYS")], SHAPE_KEYS_BEFORE);
});

test("UiScale.envVars() (HudEnv) is the schema's hud list, equal to the old ENV_VARS hand list", () => {
  const ev = load(["js/data/settings-defaults.js", "js/ui/scale.js"]);
  const vars = ev("UiScale.envVars()");
  assert.deepEqual(Object.entries(vars), Object.entries(ENV_VARS_BEFORE));
  assert.ok(Object.isFrozen(vars));
  assert.equal(ev("UiScale.envVars()"), vars, "derived once, then reused");
});
