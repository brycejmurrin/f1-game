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
import { PROFILES, bootSettingsVm, runSettingsSteps } from "../helpers/settings-apply-vm.mjs";
import { read } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
// scale.js saves the kept gear-row size through SettingRow.saveDelta (#7923 m19); the shared harness stubs
// SettingRow without it, so hand its context the real one.
const saveDelta = (() => { const c = vm.createContext({ window: {} }); vm.runInContext(read("js/ui/setting-row.js"), c, { filename: absSrc("js/ui/setting-row.js") }); return c.window.SettingRow.saveDelta; })();

const BASELINE = new URL("../data/settings-apply-baseline.json", import.meta.url);

/** The harness over a recording store: every write and notify, in order. */
function boot(p) {
  const values = { ...p.seed }, log = [], subs = [];
  const notify = (k) => { log.push("n:" + k); for (const f of subs) f(k); };
  const store = {
    get: (k, d) => (k in values && values[k] !== undefined ? values[k] : d),
    set: (k, v) => { log.push("w:" + k); if (v === undefined || v === null) delete values[k]; else values[k] = v; notify(k); return true; },
    write: (k, v) => { store.set(k, v); return { ok: true, durable: true, reason: null }; },
    subscribe: (f) => { subs.push(f); return () => {}; }, raw: () => null, rawSet: () => true,
    batch: (fn) => fn(),   // pass-through: this pin keeps the per-write order; settings-writers-batch.test.mjs pins the real store's batch
  };
  const h = bootSettingsVm(p, store);
  h.context.SettingRow.saveDelta = saveDelta;
  return { ...h, values, log };
}

const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
function record(h, step) {
  const html = h.dom.documentElement, writes = h.log.splice(0);
  return { step, htmlVars: sorted(html.style._decls), htmlData: sorted(html.dataset || {}), bodyClass: h.dom.body.className, bodyData: sorted(h.dom.body.dataset || {}), bodyShape: h.dom.body.getAttribute("data-shape"), storeLog: writes };
}
function runProfile(p) {
  const h = boot(p), steps = [];
  runSettingsSteps(h, (name) => steps.push(record(h, name)), () => { h.log.length = 0; });
  return steps;
}

test("the settings-apply pin matches tests/data/settings-apply-baseline.json at both viewports", () => {
  const got = Object.fromEntries(Object.entries(PROFILES).map(([k, p]) => [k, runProfile(p)]));
  // A missing baseline is a red, never a self-written pass (#10310 U3): only APEX_PIN_UPDATE=1 records one.
  if (process.env.APEX_PIN_UPDATE === "1") fs.writeFileSync(BASELINE, JSON.stringify(got, null, 2) + "\n");
  assert.ok(fs.existsSync(BASELINE), "tests/data/settings-apply-baseline.json is missing: record it with APEX_PIN_UPDATE=1 and say why in the PR");
  assert.deepEqual(got, JSON.parse(fs.readFileSync(BASELINE, "utf8")), "the settings-apply result moved: if intended, re-record with APEX_PIN_UPDATE=1 and say why in the PR");
});

test("the pin is a pin: the two viewports and the slider steps leave different traces", () => {
  const a = runProfile(PROFILES["852x393-coarse"]), b = runProfile(PROFILES["1728x1117-fine-ui115"]);
  assert.notDeepEqual(a[0].htmlVars, b[0].htmlVars, "boot differs by viewport (UI SIZE 115 only on the desktop)");
  assert.equal(b[0].htmlVars["--ui-scale"], "1.15");
  assert.ok(a[1].storeLog.includes("w:uiScale") && a[2].storeLog.includes("w:hudScale") && a[3].storeLog.includes("w:hudBtnScale"), "each slider writes its own key");
  assert.ok(a.length === 7 && a[5].storeLog.includes("w:appearanceShapes"), "syncShape parks through the shapes key");
});
