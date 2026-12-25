/* hud-arrange-door.test.mjs — ARRANGE HUD off the boot wall (#5976). js/ui/hud-arrange.js is a
 * LAZY_UI_PRESETS file (the eagerCodeBytes ratchet holds it off the wall); DockLayout.create (eager) opens arrangeDoor, which builds the pause-card button and its first tap
 * loads the editor alone, creates it once with G and opens it. The editor itself: hud-arrange.test.mjs;
 * the real lazy path in a browser: hud-layout.spec.js and ui-button-touch.spec.js tap #pm-hud-arrange.
 * Run: node --test tests/unit/hud-arrange-door.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/dock-layout.js"), "utf8");

function node(id) {
  const n = { id, attrs: {}, dataset: {}, children: [], parentNode: null, nextSibling: null,
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    insertBefore(child, ref) { child.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, child); } };
  return n;
}

/** A pause card with the HUD details fold; `load(files)` answers the ScriptLoader. */
function harness(load) {
  const host = node("host"), sum = node("pm-hud-details-sum");
  host.insertBefore(sum, null);
  const ids = new Map([["pm-hud-details", node("pm-hud-details")], ["pm-hud-details-sum", sum]]);
  const warns = [], loads = [], made = [];
  const ctx = {
    Log: { info() {}, warn: (_t, m) => warns.push(m), debug() {} },
    window: {}, document: { createElement: () => node(null) }, queueMicrotask,
    ScriptLoader: { create: () => ({ load: (files, edges, opts) => { loads.push({ files, edges, opts }); return load(ctx, files); } }) },
  };
  vm.createContext(ctx);
  // Dom.paintPressed (js/ui/dom.js, eager and earlier in the manifest) paints the ARRANGE HUD button.
  loadDom(ctx);
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/dock-layout.js") });
  const settings = { hidden: false };
  ids.set("pmsettings", settings);
  const G = { $: (id) => ids.get(id) || null };
  const btn = ctx.DockLayout.arrangeDoor(G, () => ctx.HudArrange.create(G));
  if (btn) ids.set(btn.id, btn);
  const define = () => {
    ctx.HudArrange = { create(g) {
      let on = false;
      made.push(g);
      return { setEditing: (v) => { on = !!v; }, isEditing: () => on };
    } };
  };
  return { ctx, G, btn, host, settings, warns, loads, made, define, settle: () => new Promise((r) => setTimeout(r, 0)) };
}

test("the door builds ARRANGE HUD beside the HUD details summary without loading the editor", () => {
  const h = harness(() => Promise.resolve(true));
  assert.equal(h.btn.id, "pm-hud-arrange");
  assert.equal(h.btn.textContent, "ARRANGE HUD");
  assert.equal(h.btn.getAttribute("aria-pressed"), "false");
  assert.deepEqual([...h.host.children.map((c) => c.id)], ["pm-hud-details-sum", "pm-hud-arrange", "pm-hud-arrange-help"]);
  assert.equal(h.loads.length, 0, "boot fetches nothing");
  assert.equal(h.ctx.DockLayout.arrangeDoor(h.G, () => null), null, "a second call finds the button and builds no copy");
});

test("first tap loads the HUD editor and its finish-card preview, creates the editor once with G and opens it; later taps toggle", async () => {
  let editor;
  const h = harness((ctx) => { h.define(); return Promise.resolve(true); });
  h.btn.onclick();
  assert.equal(h.btn.getAttribute("aria-busy"), "true");
  h.btn.onclick();   // a second tap while it loads starts no second fetch
  await h.settle();
  assert.equal(h.loads.length, 1);
  assert.deepEqual([...h.loads[0].files], ["js/ui/hud-arrange.js", "js/ui/arrange-number.js", "js/race/retired-card.js"]);
  assert.equal(h.loads[0].opts.strict, true);
  assert.deepEqual(h.made, [h.G], "create(G) ran once with game.js's G");
  assert.equal(h.btn.getAttribute("aria-busy"), null);
  editor = h.made.length;
  h.btn.onclick(); h.btn.onclick(); h.btn.onclick();
  assert.equal(h.made.length, editor, "toggles reuse the one editor");
  assert.equal(h.loads.length, 1, "and never fetch again");
});

test("a failed load logs, says so on the door and the next tap retries (#9270: never a silent dead button)", async () => {
  let fail = true;
  const said = [];
  const h = harness(() => { if (fail) return Promise.reject(new Error("offline")); h.define(); return Promise.resolve(true); });
  h.G.announce = (msg) => said.push(msg);
  const tip = h.host.children.find((c) => c.id === "pm-hud-arrange-help"), help = tip.textContent;
  h.btn.onclick();
  await h.settle();
  assert.equal(h.made.length, 0);
  assert.equal(h.warns.length, 1);
  assert.equal(h.btn.getAttribute("aria-busy"), null);
  assert.deepEqual(said, ["Could not open ARRANGE HUD. Tap again to retry."]);
  assert.equal(tip.textContent, said[0], "the help line under the door carries the failure while SETTINGS covers the race");
  assert.equal(tip.dataset.help, "keep", "HELP TEXT: HIDE must not hide the failure");
  fail = false;
  h.btn.onclick();
  await h.settle();
  assert.equal(h.loads.length, 2);
  assert.equal(h.made.length, 1);
  assert.equal(tip.textContent, help, "a good open puts the help back");
  assert.equal("help" in tip.dataset, false, "and HIDE may hide the help again: the attribute is gone, not empty");
});

test("a lazy load refused for a newer live build tells the player to reload, not to tap again (#9270)", async () => {
  const said = [];
  const h = harness((ctx) => { ctx.UpdateCheck = { blocksLazyLoad: (o) => (assert.equal(o?.quiet, true), true) }; return Promise.resolve(false); });
  h.G.announce = (msg) => said.push(msg);
  h.btn.onclick();
  await h.settle();
  assert.equal(h.made.length, 0);
  assert.deepEqual(said, ["New version ready. Reload to open ARRANGE HUD."]);
  assert.equal(h.host.children.find((c) => c.id === "pm-hud-arrange-help").textContent, said[0]);
});

test("leaving Settings after a failed open puts the help back (#9270)", async () => {
  let leave;
  const h = harness(() => Promise.reject(new Error("offline")));
  const lookup = h.G.$, host = node("host2"), sum = node("pm-hud-details-sum");
  h.ctx.SettingsNav = { onLeave: fn => { leave = fn; } };
  host.insertBefore(sum, null);
  h.G.$ = id => id === "pm-hud-details-sum" ? sum : id === "pm-hud-arrange" ? null : lookup(id);
  const btn = h.ctx.DockLayout.arrangeDoor(h.G, () => null);
  const tip = host.children.find(c => c.id === "pm-hud-arrange-help"), help = tip.textContent;
  btn.onclick();
  await h.settle();
  assert.notEqual(tip.textContent, help);
  leave();
  assert.equal(tip.textContent, help);
  assert.equal("help" in tip.dataset, false);
});

test("leaving Settings before Arrange HUD loads keeps the editor closed until the next tap", async () => {
  let complete, opens = 0;
  const h = harness(() => new Promise(resolve => { complete = resolve; }));
  h.btn.onclick();
  h.settings.hidden = true;
  h.ctx.HudArrange = { create: () => ({ isEditing: () => false, setEditing: on => { if (on) opens++; } }) };
  complete(true);
  await h.settle();
  assert.equal(opens, 0);
  h.settings.hidden = false;
  h.btn.onclick();
  assert.equal(opens, 1);
});

test("Arrange preserves pending edits and the real opener while switching modes", async () => {
  const h = harness(() => Promise.resolve(true));
  const nav = node("pm-settings-index"), display = node("pm-open-display");
  nav.insertBefore(display, null);
  const lookup = h.G.$;
  h.G.$ = id => id === display.id ? display : id === h.btn.id ? null : lookup(id);
  h.define();
  const steps = [];
  let toButtons;
  let finishLoad;
  let ready = async () => false;
  const controller = h.ctx.DockLayout.arrangeDoor(h.G, change => {
    toButtons = change;
    return {
      isEditing: () => false,
      setEditing: (on, restore, accept, entry) => steps.push(on ? ["open HUD", { ...entry }] : ["close HUD", accept, !!entry?.suspend]),
    };
  }, {
    ready: () => ready(),
    setEditing: (on, restore, accept, entry) => steps.push(on ? ["open buttons", { ...entry }] : ["close buttons", accept, !!entry?.suspend]),
    finishDraft: accept => steps.push(["finish buttons", accept]),
  });
  const hub = nav.children.find(el => el.id === "pm-arrange-layout");
  const appearance = node("visible-appearance-door");
  appearance.focus = () => steps.push(["restored Appearance focus"]);
  controller.open("hud", appearance);
  await h.settle();
  assert.ok(hub);
  assert.deepEqual(steps, [["open HUD", { opener: appearance }]]);
  let side = "left";
  const entry = () => ({ side, opener: appearance });
  assert.equal(await toButtons(entry, () => true), false, "a failed load leaves the draft open");
  ready = async () => true;
  assert.equal(await toButtons(entry, () => false), false, "a stale switch cannot reopen an editor");
  assert.deepEqual(steps, [["open HUD", { opener: appearance }]]);
  ready = () => new Promise(resolve => { finishLoad = resolve; });
  const switched = toButtons(entry, () => true);
  side = "right";
  finishLoad(true);
  assert.equal(await switched, true);
  assert.equal(await controller.switchMode("hud", entry, () => true), true);
  assert.equal(controller.close(false), true);
  await h.settle();
  assert.deepEqual(steps, [
    ["open HUD", { opener: appearance }], ["close HUD", false, true], ["open buttons", { ...entry(), resume: false }],
    ["close buttons", false, true], ["open HUD", { ...entry(), resume: true }],
    ["close HUD", false, false], ["finish buttons", false], ["restored Appearance focus"],
  ]);
});

test("a Settings route change invalidates a pending Arrange request even if the player comes back", async () => {
  const h = harness(() => Promise.resolve(true));
  const lookup = h.G.$;
  h.G.$ = id => id === h.btn.id ? null : lookup(id);
  let leave, complete, opened = 0;
  h.ctx.SettingsNav = { onLeave: fn => { leave = fn; } };
  h.ctx.ScriptLoader.create = () => ({ load: () => new Promise(resolve => { complete = resolve; }) });
  const btn = h.ctx.DockLayout.arrangeDoor(h.G, () => ({ isEditing: () => false, setEditing: () => { opened++; } }));
  btn.onclick();
  leave();
  h.ctx.HudArrange = {};
  complete(true);
  await h.settle();
  assert.equal(opened, 0);
  assert.equal(btn.getAttribute("aria-busy"), null);
  btn.onclick();
  assert.equal(opened, 1);
});

test("closing Arrange places TEAR again, after the HUD editor has put the map down (#14937)", async () => {
  const h = harness(() => Promise.resolve(true));
  h.define();
  const steps = [], nav = node("pm-settings-index"), lookup = h.G.$;
  h.G.$ = id => id === h.btn.id ? null : id === nav.id ? nav : lookup(id);
  h.ctx.document.getElementById = id => { if (id === "tear-off-btn") steps.push("TEAR"); return null; };
  const controller = h.ctx.DockLayout.arrangeDoor(h.G, () => ({ isEditing: () => false, setEditing: on => steps.push(on ? "open" : "closed") }),
    { ready: async () => true, setEditing() {}, finishDraft() {} });
  controller.open("hud", Object.assign(node("opener"), { focus() {} }));
  await h.settle();
  steps.length = 0;
  controller.close(true);
  assert.deepEqual(steps, ["closed", "TEAR"]);
});
