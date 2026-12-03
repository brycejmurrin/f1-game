/* settings-apply-pin.test.mjs — pins what the settings-apply path leaves behind (#7401 P2, #7924 member 1).
 *
 * The real js/ui/scale.js, appearance-studio(-ui).js and layout-presets.js run in a VM over a recording store. Per
 * viewport (852x393 coarse, 1728x1117 fine with UI SIZE 115) the pin records, after each step, the <html> inline vars,
 * the body class and data-*, the <html> data-*, and the ordered store write/notify log. Steps: both size sliders,
 * applySnapshot on Bryce's live export, syncShape wide -> tall -> wide. The refactor PRs (#7401 P3-P12) must leave
 * tests/data/settings-apply-baseline.json unchanged.
 *
 * Re-record ONLY for an intended change:  APEX_PIN_UPDATE=1 node --test tests/unit/settings-apply-pin.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";

const rd = (f) => fs.readFileSync(new URL("../../" + f, import.meta.url), "utf8");
const BASELINE = new URL("../data/settings-apply-baseline.json", import.meta.url);
const live = JSON.parse(rd("tests/data/settings-live-export-2026-11-26.json"));
const liveFlat = { ...live.settings.display, ...live.settings.appearance };

const PROFILES = {
  "852x393-coarse": { w: 852, h: 393, coarse: true, roomy: false, seed: {} },
  "1728x1117-fine-ui115": { w: 1728, h: 1117, coarse: false, roomy: true, seed: { uiScale: 115 } },
};

function boot(p) {
  const dom = makeDom(), values = { ...p.seed }, log = [], subs = [];
  const notify = (k) => { log.push("n:" + k); for (const f of subs) f(k); };
  const store = {
    get: (k, d) => (k in values && values[k] !== undefined ? values[k] : d),
    set: (k, v) => { log.push("w:" + k); if (v === undefined || v === null) delete values[k]; else values[k] = v; notify(k); return true; },
    write: (k, v) => { store.set(k, v); return { ok: true, durable: true, reason: null }; },
    subscribe: (f) => { subs.push(f); return () => {}; }, raw: () => null, rawSet: () => true,
  };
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
  vm.runInContext(rd("js/data/settings-defaults.js"), context, { filename: absSrc("js/data/settings-defaults.js") });   // boot: the schema tags (#7924 m5)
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
  vm.runInContext(attach[0], context, { filename: absSrc("tests/unit/settings-apply-pin.test.mjs") });
  return { dom, values, log, context, studio: context.AppearanceStudio, presets: context.LayoutPresets };
}

const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
function record(h, step) {
  const html = h.dom.documentElement, writes = h.log.splice(0);
  return { step, htmlVars: sorted(html.style._decls), htmlData: sorted(html.dataset || {}), bodyClass: h.dom.body.className, bodyData: sorted(h.dom.body.dataset || {}), bodyShape: h.dom.body.getAttribute("data-shape"), storeLog: writes };
}
const drag = (h, id, ev, v) => { const el = h.dom.byId(id); el[ev]({ target: { value: String(v) }, preventDefault() {}, stopPropagation() {} }); };

function runProfile(p) {
  const h = boot(p), steps = [record(h, "boot")];
  drag(h, "pm-uiscale", "onchange", 130); steps.push(record(h, "uiScale slider -> 130"));
  drag(h, "pm-hudscale", "oninput", 120); steps.push(record(h, "hudScale slider -> 120"));
  drag(h, "pm-btnscale", "oninput", 150); steps.push(record(h, "hudBtnScale slider -> 150"));
  const known = Object.keys(h.studio.snapshot());
  const fromLive = Object.fromEntries(Object.entries(liveFlat).filter(([k]) => known.includes(k)));
  h.studio.applySnapshot({ ...h.studio.snapshot(), ...fromLive }); steps.push(record(h, "applySnapshot(live export)"));
  h.presets.setShapeMode("separate"); h.log.length = 0;
  h.dom.body.setAttribute("data-shape", "tall"); h.presets.syncShape("tall"); steps.push(record(h, "syncShape wide->tall"));
  h.studio.applySnapshot({ ...h.studio.snapshot(), uiScale: 90, hudScale: 100 }, { history: false }); h.log.length = 0;
  h.dom.body.setAttribute("data-shape", "wide"); h.presets.syncShape("wide"); steps.push(record(h, "syncShape tall->wide"));
  return steps;
}

test("the settings-apply pin matches tests/data/settings-apply-baseline.json at both viewports", () => {
  const got = Object.fromEntries(Object.entries(PROFILES).map(([k, p]) => [k, runProfile(p)]));
  if (process.env.APEX_PIN_UPDATE === "1" || !fs.existsSync(BASELINE)) { fs.writeFileSync(BASELINE, JSON.stringify(got, null, 2) + "\n"); return; }
  assert.deepEqual(got, JSON.parse(fs.readFileSync(BASELINE, "utf8")), "the settings-apply result moved: if intended, re-record with APEX_PIN_UPDATE=1 and say why in the PR");
});

test("the pin is a pin: the two viewports and the slider steps leave different traces", () => {
  const a = runProfile(PROFILES["852x393-coarse"]), b = runProfile(PROFILES["1728x1117-fine-ui115"]);
  assert.notDeepEqual(a[0].htmlVars, b[0].htmlVars, "boot differs by viewport (UI SIZE 115 only on the desktop)");
  assert.equal(b[0].htmlVars["--ui-scale"], "1.15");
  assert.ok(a[1].storeLog.includes("w:uiScale") && a[2].storeLog.includes("w:hudScale") && a[3].storeLog.includes("w:hudBtnScale"), "each slider writes its own key");
  assert.ok(a.length === 7 && a[5].storeLog.includes("w:appearanceShapes"), "syncShape parks through the shapes key");
});
