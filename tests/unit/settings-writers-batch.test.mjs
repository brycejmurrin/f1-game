/* settings-writers-batch.test.mjs — the settings writers go through store.batch (#7924 member 4, #7401 P6).
 *
 * The real js/core/store.js under the settings-apply harness (tests/helpers/settings-apply-vm.mjs): per pinned user
 * action (both size sliders, applySnapshot on Bryce's live export, syncShape wide -> tall -> wide) a subscriber
 * hears each written key ONCE, only after the action's last write, and the action ends in exactly one notification
 * of its own: the key's event for a one-key action, else one {batch} summary. The <html>/<body> state each action
 * leaves stays the settings-apply pin's (tests/data/settings-apply-baseline.json): batching moves notifies, not paint.
 *
 * Run: node --test tests/unit/settings-writers-batch.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { PROFILES, bootSettingsVm, runSettingsSteps } from "../helpers/settings-apply-vm.mjs";

const BASELINE = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/settings-apply-baseline.json"), "utf8"));

/** The real GameStore.store over an in-memory localStorage, seeded with `seed`. */
function realStore(seed) {
  const m = new Map();
  const ctx = { console, Log: { warn() {}, info() {}, error() {}, debug() {} },
    localStorage: { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k),
      clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } } };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/store.js"), "utf8") + "\n;globalThis.GameStore = GameStore;", ctx, { filename: absSrc("js/core/store.js") });
  const store = ctx.GameStore.store;
  for (const [k, v] of Object.entries(seed)) store.set(k, v);
  return store;
}

/** The real SettingRow.saveDelta, loaded from js/ui/setting-row.js. */
const SAVE_DELTA = (() => {
  const c = vm.createContext({ window: {} });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/setting-row.js"), "utf8"), c, { filename: absSrc("js/ui/setting-row.js") });
  return c.window.SettingRow.saveDelta;
})();

const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

/** Run the pinned actions over the real store; per action: the writes, the notifications and the paint state. */
function runProfile(p) {
  const store = realStore(p.seed), log = [];
  const set = store.set.bind(store);
  store.set = (k, v) => { log.push({ w: k }); return set(k, v); };   // own property: the modules call store.set(...)
  store.subscribe((c) => log.push({ n: c }));
  const h = bootSettingsVm(p, store), steps = [];
  h.context.SettingRow.saveDelta = SAVE_DELTA;   // the harness stub lacks the real null-at-default saver (#7923 m19)
  const record = (step) => {
    const html = h.dom.documentElement;
    steps.push({ step, log: log.splice(0), paint: { htmlVars: sorted(html.style._decls), htmlData: sorted(html.dataset || {}),
      bodyClass: h.dom.body.className, bodyData: sorted(h.dom.body.dataset || {}), bodyShape: h.dom.body.getAttribute("data-shape") } });
  };
  runSettingsSteps(h, record, () => { log.length = 0; });
  return steps;
}

for (const [name, p] of Object.entries(PROFILES)) {
  test(`${name}: each settings action notifies each key once, after its last write, and ends in one notification`, () => {
    const steps = runProfile(p);
    const actions = steps.filter((s) => s.step !== "boot");
    assert.equal(actions.length, 6);
    for (const { step, log } of actions) {
      const writes = log.filter((e) => e.w).map((e) => e.w), notes = log.filter((e) => e.n).map((e) => e.n);
      const keyed = notes.filter((c) => typeof c.key === "string").map((c) => c.key), sums = notes.filter((c) => c.batch);
      assert.ok(writes.length >= 1, step + ": the action writes");
      assert.deepEqual([...new Set(keyed)].sort(), [...new Set(writes)].sort(), step + ": every written key is heard");
      assert.equal(new Set(keyed).size, keyed.length, step + ": no key is heard twice: " + keyed.join(","));
      const lastWrite = log.findLastIndex((e) => e.w), firstNote = log.findIndex((e) => e.n);
      assert.ok(firstNote > lastWrite, step + ": no subscriber runs between the action's writes: " + JSON.stringify(log.map((e) => e.w || "n:" + (e.n.key ?? "batch"))));
      if (writes.length === 1) assert.equal(sums.length, 0, step + ": a one-key action is its own one notification");
      else {
        assert.equal(sums.length, 1, step + ": a multi-key action ends in ONE summary");
        assert.equal(notes.at(-1), sums[0], step + ": the summary comes last");
        assert.deepEqual([...sums[0].batchKeys].sort(), [...new Set(writes)].sort(), step + ": the summary names the action's keys");
        assert.equal(sums[0].count, writes.length);
      }
    }
    const back = actions.find((s) => s.step === "syncShape tall->wide").log.filter((e) => e.w).map((e) => e.w);
    assert.ok(back[0] === "appearanceShapes" && back.length > 1, "a swapping rotation writes the shapes key, then the parked values, in one batch");
  });

  test(`${name}: batching moves notifies, not paint — every action leaves the settings-apply pin's state`, () => {
    const steps = runProfile(p), base = BASELINE[name];
    assert.deepEqual(steps.map((s) => s.step), base.map((s) => s.step));
    steps.forEach((s, i) => {
      const { step, storeLog: _w, ...paint } = base[i];
      assert.deepEqual(s.paint, paint, step + ": <html>/<body> state differs from tests/data/settings-apply-baseline.json");
      assert.deepEqual([...new Set(s.log.filter((e) => e.w).map((e) => e.w))],
        [...new Set(base[i].storeLog.filter((e) => e.startsWith("w:")).map((e) => e.slice(2)))], step + ": the same keys, written in the same order");
    });
  });
}
