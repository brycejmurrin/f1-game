/* settings-apply-vm.mjs — the settings-apply harness shared by settings-apply-pin.test.mjs (a recording store) and
 * settings-writers-batch.test.mjs (the real js/core/store.js). The real scale.js, appearance-studio(-ui).js,
 * layout-presets.js and game.js's AppearanceStudio.attach run over the given store at one viewport profile.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { makeDom } from "./mini-dom.mjs";
import { absSrc } from "./abs-src.mjs";
import { loadUiShape } from "./ui-shape-load.mjs";
import { loadSettingsDefaults } from "./ui-scale-load.mjs";
import { gameSource } from "./game-source.mjs";
import { ensureM4 } from "./mat4-vm.mjs";

const rd = (f) => fs.readFileSync(new URL("../../" + f, import.meta.url), "utf8");
const live = JSON.parse(rd("tests/data/settings-live-export-2026-11-26.json"));
export const LIVE_FLAT = { ...live.settings.display, ...live.settings.appearance };

export const PROFILES = {
  "852x393-coarse": { w: 852, h: 393, coarse: true, roomy: false, seed: {} },
  "1728x1117-fine-ui115": { w: 1728, h: 1117, coarse: false, roomy: true, seed: { uiScale: 115 } },
};

/** Boot the settings modules at profile `p` over `store`; returns the DOM and the two Studio globals. */
export function bootSettingsVm(p, store) {
  const dom = makeDom();
  dom.body.setAttribute("data-shape", "wide");
  const mm = (q) => ({ matches: /pointer: coarse/.test(q) ? p.coarse && !/min-width: 1600/.test(q) : /pointer: fine\) and \(min-width: 1600/.test(q) ? p.roomy : false, addEventListener() {} });
  const context = vm.createContext({ GameStore: { store }, document: { readyState: "loading", addEventListener() {}, documentElement: dom.documentElement, body: dom.body, getElementById: dom.document.getElementById, querySelector: dom.document.querySelector, querySelectorAll: dom.document.querySelectorAll },
    window: { matchMedia: mm, innerWidth: p.w, innerHeight: p.h }, Log: { info() {}, warn() {} }, setTimeout: () => 0, clearTimeout() {},
    requestAnimationFrame: () => 1, SettingRow: { paint() {}, wire() {}, labels: (v) => v }, PerfGov: { setAutoRes() {} },
    ScreenLooks: { normalize: (_i, v) => ({ ...v }), apply() {}, refresh() {} }, AppearanceOpts: { restore() {} },
    G: {}, mirrorPass: { setMode() {} }, paintHudDetailsSummary() {}, syncMetricsOverlayCompact() {}, uiExperience: { previewScene() {} },
    scaleDeps: { $: (id) => dom.byId(id), els: {}, store, gfx: {} } });
  context.window.document = context.document; context.window.UiShape = undefined;
  loadUiShape(context);
  loadSettingsDefaults(context);   // boot: the schema tags scale.js and layout-presets.js read (#7924 m5)
  vm.runInContext(rd("js/ui/scale.js"), context, { filename: absSrc("js/ui/scale.js") });
  vm.runInContext("const uiScale = UiScale.create(scaleDeps);", context);
  ensureM4(context);
  vm.runInContext(rd("js/ui/appearance-studio-ui.js").replace(/^const AppearanceStudioBody/m, "var AppearanceStudioBody"), context, { filename: absSrc("js/ui/appearance-studio-ui.js") });
  ensureM4(context);
  vm.runInContext(rd("js/ui/appearance-studio.js").replace(/^const AppearanceStudio/m, "var AppearanceStudio"), context, { filename: absSrc("js/ui/appearance-studio.js") });
  ensureM4(context);
  vm.runInContext(rd("js/ui/layout-presets.js").replace(/^const LayoutPresets/m, "var LayoutPresets"), context, { filename: absSrc("js/ui/layout-presets.js") });
  const attach = gameSource().match(/AppearanceStudio\.attach\(\{[\s\S]*?\n\}\);/);
  assert.ok(attach, "game.js attaches the Studio's visual owners");
  vm.runInContext(attach[0], context, { filename: absSrc("tests/helpers/settings-apply-vm.mjs") });
  return { dom, context, studio: context.AppearanceStudio, presets: context.LayoutPresets };
}

const drag = (h, id, ev, v) => { const el = h.dom.byId(id); el[ev]({ target: { value: String(v) }, preventDefault() {}, stopPropagation() {} }); };

/** The pinned user actions, in order: `record(name)` after each, `clear()` where set-up writes are not part of a step. */
export function runSettingsSteps(h, record, clear) {
  record("boot");
  drag(h, "pm-uiscale", "onchange", 130); record("uiScale slider -> 130");
  drag(h, "pm-hudscale", "oninput", 120); record("hudScale slider -> 120");
  drag(h, "pm-btnscale", "oninput", 150); record("hudBtnScale slider -> 150");
  const known = Object.keys(h.studio.snapshot());
  const fromLive = Object.fromEntries(Object.entries(LIVE_FLAT).filter(([k]) => known.includes(k)));
  h.studio.applySnapshot({ ...h.studio.snapshot(), ...fromLive }); record("applySnapshot(live export)");
  h.presets.setShapeMode("separate"); clear();
  h.dom.body.setAttribute("data-shape", "tall"); h.presets.syncShape("tall"); record("syncShape wide->tall");
  h.studio.applySnapshot({ ...h.studio.snapshot(), uiScale: 90, hudScale: 100 }, { history: false }); clear();
  h.dom.body.setAttribute("data-shape", "wide"); h.presets.syncShape("wide"); record("syncShape tall->wide");
}
