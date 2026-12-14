/* screen-looks-build-retry — #11885 A2: ScreenLooks.build() marks itself done only
 * after every fold mounts, so a throw mid-build leaves the next APPEARANCE enter a
 * retry instead of a page with missing folds for the rest of the session. Runs the
 * REAL SettingRow, PauseOpts and ScreenLooks in node:vm over the mini DOM.
 *
 * Run: node --test tests/unit/screen-looks-build-retry.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function boot(failing = "wireRows") {
  const dom = makeDom();
  const mk = (tag, id, parent) => { const e = dom.makeElement(tag, id); (parent || dom.body).appendChild(e); return e; };
  const settings = mk("dialog", "pmsettings");
  settings.hidden = true;   // not showing at load: the APPEARANCE enter is the only trigger
  const panel = mk("section", "pm-panel-appearance", settings);
  const pause = mk("details", "pm-pausemenu", panel);
  mk("summary", "pm-pausemenu-sum", pause);
  const pauseBody = mk("div", "pm-pausemenu-body", pause);
  const ts = mk("details", "pm-titlescreen", panel);
  mk("summary", "pm-titlescreen-sum", ts);
  mk("div", "pm-titlescreen-body", ts);
  const get = dom.document.getElementById;
  dom.document.getElementById = (id) => (dom.has(id) ? get(id) : null);
  const data = {};
  const store = {
    get: (k, d) => (k in data ? data[k] : d),
    set: (k, v) => { if (v === null) delete data[k]; else data[k] = v; },
    subscribe: () => () => {},
  };
  const enters = [];
  class MutationObserver { constructor(fn) { this.fn = fn; } observe() {} }
  const sb = {
    document: dom.document, GameStore: { store }, MutationObserver,
    Log: { info() {}, warn() {} },
    setTimeout: () => 0, clearTimeout() {},
    SheetShape: { reclassify() {} }, innerWidth: 844, innerHeight: 390,
    SettingsNav: { lazy() {}, onEnter: (fn) => enters.push(fn) },
  };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  const run = (f) => (loadUiShape(ctx), vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) }));
  ensureM4(ctx);
  for (const f of ["js/ui/dom.js", "js/ui/setting-row.js", "js/ui/settings-export.js", "js/ui/pause-opts.js"]) run(f);
  // The first screen (PAUSE MENU) calls PauseOpts.wireRows before its heading is added and
  // PauseOpts.apply (paintSum, once per PAUSE listener) after it: make one of them throw once,
  // and count apply calls so a stacked onChange listener shows up.
  let throws = failing ? 1 : 0;
  const calls = { apply: 0 };
  vm.runInContext("PauseOpts = Object.assign({}, PauseOpts)", ctx);
  for (const name of ["wireRows", "apply"]) {
    const real = ctx.PauseOpts[name];
    ctx.PauseOpts[name] = function () {
      if (name === "apply") calls.apply++;
      if (name === failing && throws > 0) { throws--; throw new Error(failing + " failed once"); }
      return real?.apply(this, arguments);
    };
  }
  run("js/ui/screen-looks.js");
  const enter = () => { for (const fn of enters) fn("appearance"); };
  return { dom, enter, pauseBody, calls, S: vm.runInContext("ScreenLooks", ctx) };
}

for (const failing of ["wireRows", "apply"]) test(`a build whose PauseOpts.${failing} throws once runs again on the next build(), without duplicating rows`, () => {
  const { dom, enter, pauseBody, calls, S } = boot(failing);
  assert.equal(dom.has("pm-look-select"), false, "nothing builds before the APPEARANCE enter");
  assert.throws(enter, new RegExp(failing + " failed once"));
  assert.equal(pauseBody.children.filter((c) => c.textContent === "BUTTONS & CARD").length, 0, "the failed attempt left the host clean");
  assert.equal(dom.has("pm-look-select"), false, "the throw stopped the build");
  enter();
  const ids = S.SCREENS.filter((s) => !s.host).map((s) => "pm-look-" + s.id);
  for (const id of ids) assert.equal(dom.has(id), true, id + " mounts on the retry");
  const cards = pauseBody.children.filter((c) => c.textContent === "BUTTONS & CARD");
  assert.equal(cards.length, 1, "the PAUSE MENU rows are built once");
  enter();
  assert.equal(pauseBody.children.filter((c) => c.textContent === "BUTTONS & CARD").length, 1, "a later enter is a no-op");
  // The retried PAUSE MENU matches a build that never threw: one row set, one onChange listener.
  const clean = boot(null);
  clean.enter();
  assert.equal(pauseBody.children.length, clean.pauseBody.children.length, "one PAUSE MENU row set");
  const delta = (rig) => { const n = rig.calls.apply; rig.S.reset("pause"); return rig.calls.apply - n; };
  assert.equal(delta({ calls, S }), delta(clean), "one PAUSE MENU onChange listener (apply runs as often as a clean build's)");
});
