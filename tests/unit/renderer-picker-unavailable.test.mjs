/* renderer-picker-unavailable.test.mjs — ctxLost / boot Graphics unavailable panel deps.
 * Run: node --test tests/unit/renderer-picker-unavailable.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { seedStore } from "../helpers/seed-store.mjs";
import { seedClipboard } from "../helpers/seed-clipboard.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

function element(tag, id) {
  const listeners = {};
  return {
    tagName: tag.toUpperCase(), id: id || "", hidden: true, inert: false, open: false,
    disabled: false, children: [], style: {}, attributes: {}, textContent: "",
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
    append(...children) { for (const child of children) this.appendChild(child); },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    async click() {
      let result;
      if (this.onclick) result = this.onclick();
      for (const fn of (listeners.click || [])) fn({ target: this });
      return result;
    },
    focus() { this.focused = true; },
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
}

function descendants(node) {
  return [node, ...node.children.flatMap(descendants)];
}

function bootPicker({ windowName = "", ls = null, ss = null, survey = null, copyOk = true, race = false, roster = null } = {}) {
  const byId = {
    nogl: element("div", "nogl"),
    loading: element("div", "loading"),
    "race-settings": element("dialog", "race-settings"),
  };
  const hud = element("div", "hud");
  const overlay = element("div", "overlay");
  const dataDialog = element("dialog", "datahub");
  const helpDialog = element("dialog", "howtoplay");
  const document = {
    readyState: "loading",
    createElement: (tag) => element(tag),
    getElementById: (id) => byId[id] || null,
    addEventListener() {},
  };
  if (race) document.body = { dataset: { race: "1" } };
  const win = { addEventListener() {}, name: windowName };
  const location = { reloads: 0, reload() { this.reloads++; } };
  const mapStore = (m) => m && makeStorage(m);
  const ctx = vm.createContext({
    document,
    localStorage: mapStore(ls) || { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: mapStore(ss) || { getItem: () => null, removeItem() {} },
    navigator: {},
    location,
    queueMicrotask,
    window: win,
  });
  if (survey) ctx.SurveyHud = survey;
  if (roster) ctx.ApexRoster = roster;
  const timers = [];
  if (race) { ctx.setTimeout = (fn, ms) => { timers.push(ms); return timers.length; }; ctx.clearTimeout = () => {}; }
  seedLog(ctx);
  seedStore(ctx);
  seedClipboard(ctx);
  const copied = [];
  ctx.ApexClipboard = { write: async (text) => { copied.push(text); return copyOk; } };
  vm.runInContext(read("js/perf/gfx-escalation.js"), ctx, { filename: absSrc("js/perf/gfx-escalation.js") });
  vm.runInContext(read("js/perf/renderer-picker.js"), ctx, { filename: absSrc("js/perf/renderer-picker.js") });
  vm.runInContext(read("js/render/shared/compatibility-recovery.js"), ctx, { filename: absSrc("js/render/shared/compatibility-recovery.js") });
  const G = vm.runInContext("RendererPicker", ctx);
  return {
    G, byId, hud, overlay, dataDialog, helpDialog, document, win, location, copied, timers, ctx,
    warnRecords: () => ctx.Log.records({ level: "warn", limit: 20 }),
  };
}

function dataHubButton(panel) {
  const controls = descendants(panel).filter((n) => n.tagName === "BUTTON");
  return controls.find((n) => n.textContent === "DATA HUB");
}

function statusLine(panel) {
  return descendants(panel).find((n) => n.tagName === "P" && n.attributes && n.attributes.role === "status") || null;
}

test("showUnavailable panel-only uses registered defaults for Data Hub", async () => {
  const { G, byId, hud, overlay } = bootPicker();
  let ensureCalls = 0;
  let openCalls = 0;
  G.setUnavailableDefaults({
    hud, overlay,
    ensureDataHub: async () => { ensureCalls++; return true; },
    openDataHub: () => { openCalls++; },
    dataDialog: element("dialog"),
    dataClose: element("button"),
  });
  G.showUnavailable({ panel: byId.nogl });
  assert.equal(hud.hidden, true);
  assert.equal(hud.inert, true);
  assert.equal(overlay.hidden, true);
  const data = dataHubButton(byId.nogl);
  assert.ok(data);
  await data.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(ensureCalls, 1);
  assert.equal(openCalls, 1);
  assert.equal(data.disabled, false);
});

test("clearGfxBootRecovery clears window.name ctx-loss tally", () => {
  for (const prefix of ["", "player-owned-name", "line one\nline two"]) {
    const { G, win } = bootPicker({ windowName: prefix + (prefix ? "\n" : "") + "apex26.ctxLostReloads=3" });
    G.clearGfxBootRecovery();
    assert.equal(win.name, prefix);
  }
});

test("showUnavailable Data Hub failure re-enables the button and shows status", async () => {
  for (const scenario of ["missing", "reject", "false"]) {
    const { G, byId } = bootPicker();
    const defaults = scenario === "missing"
      ? {}
      : {
        ensureDataHub: scenario === "reject"
          ? async () => { throw new Error("load failed"); }
          : async () => false,
        openDataHub: () => { throw new Error("should not open"); },
      };
    G.setUnavailableDefaults(defaults);
    G.showUnavailable({ panel: byId.nogl });
    const data = dataHubButton(byId.nogl);
    await data.click();
    await new Promise((r) => setImmediate(r));
    const status = statusLine(byId.nogl);
    assert.equal(status && status.textContent, "Data Hub could not be loaded.", scenario);
    assert.equal(data.disabled, false, scenario);
  }
});

// ── Characterization pins (#7151 row 9 carve): the panel's whole observable contract, written
// against RendererPicker's public surface so they pass unchanged when the dialog leaves the file.

function buttons(panel) {
  return descendants(panel).filter((n) => n.tagName === "BUTTON");
}
const tick = () => new Promise((r) => setImmediate(r));

test("showUnavailable paints the recovery panel: copy, buttons, roles, focus, covered layers hidden", () => {
  const { G, byId, hud, overlay } = bootPicker();
  byId.loading.hidden = false;
  byId["race-settings"].hidden = false;
  G.showUnavailable({ panel: byId.nogl, hud, overlay });
  assert.equal(byId.nogl.hidden, false);
  assert.equal(hud.hidden, true); assert.equal(hud.inert, true);
  assert.equal(overlay.hidden, true); assert.equal(overlay.inert, true);
  assert.equal(byId.loading.hidden, true);
  assert.equal(byId["race-settings"].hidden, true);
  const [body] = byId.nogl.children;
  assert.equal(byId.nogl.children.length, 1);
  assert.equal(body.tagName, "DIV");
  assert.equal(body.attributes["data-gfx-recovery"], "");
  const [title, detail, actions, status] = body.children;
  assert.equal(title.tagName, "H2");
  assert.equal(title.textContent, "Graphics unavailable");
  assert.equal(detail.tagName, "P");
  assert.equal(detail.textContent, "Apex 26 could not start a compatible graphics renderer. You can retry, select the WebGL2 fallback, or use the game\u2019s help and data tools.");
  assert.equal(actions.attributes["data-gfx-recovery-actions"], "");
  assert.deepEqual(actions.children.map((b) => b.textContent), ["RETRY", "USE WEBGL2", "COPY DIAGNOSTICS", "HELP", "DATA HUB"]);
  assert.ok(actions.children.every((b) => b.type === "button"));
  assert.equal(status.tagName, "P");
  assert.equal(status.attributes.role, "status");
  assert.equal(status.attributes["aria-live"], "polite");
  assert.equal(actions.children[0].focused, true, "RETRY takes focus");
});

test("showUnavailable: call opts win over registered defaults; unset fields fall back to them", () => {
  const { G, hud, overlay } = bootPicker();
  const defHud = element("div", "hud-default");
  defHud.hidden = false; hud.hidden = false; overlay.hidden = false;
  G.setUnavailableDefaults({ hud: defHud, overlay });
  G.showUnavailable({ hud });
  assert.equal(hud.hidden, true, "opts.hud replaces the default");
  assert.equal(defHud.hidden, false, "the overridden default is untouched");
  assert.equal(overlay.hidden, true, "a field opts leaves out comes from the defaults");
  const n = bootPicker();
  n.G.setUnavailableDefaults("not an object");
  assert.doesNotThrow(() => n.G.showUnavailable());
  assert.doesNotThrow(() => n.G.showUnavailable({ hud: n.hud }), "no panel still hides the layers");
  assert.equal(n.hud.inert, true);
});

test("showUnavailable survey mode keeps the HUD and hands the chrome to SurveyHud", () => {
  const held = [];
  const survey = { armed: () => true, holdChrome: (a) => { held.push(a); } };
  const { G, byId, hud, overlay, document } = bootPicker({ survey });
  hud.hidden = true; hud.inert = true;
  overlay.hidden = false; overlay.inert = true;
  byId.nogl.hidden = false;
  G.showUnavailable({ panel: byId.nogl, hud, overlay });
  assert.equal(byId.nogl.hidden, true);
  assert.equal(byId.nogl.children.length, 0, "no recovery panel in survey mode");
  assert.equal(hud.hidden, false); assert.equal(hud.inert, false);
  assert.equal(overlay.hidden, true); assert.equal(overlay.inert, false);
  assert.equal(held.length, 1);
  assert.equal(held[0].document, document);
  assert.equal(held[0].els.hud, hud); assert.equal(held[0].els.overlay, overlay); assert.equal(held[0].els.nogl, byId.nogl);
  const throwing = bootPicker({ survey: { armed: () => true, holdChrome: () => { throw new Error("x"); } } });
  assert.doesNotThrow(() => throwing.G.showUnavailable({ panel: throwing.byId.nogl }));
});

test("RETRY and USE WEBGL2 scrub the recovery latches, keep or set the pick, and reload", () => {
  for (const [label, pick] of [["RETRY", "webgpu"], ["USE WEBGL2", "webgl2"]]) {
    const ls = new Map();
    const ss = new Map();
    const h = bootPicker({ ls, ss, windowName: "apex26.ctxLostReloads=2" });
    for (const k of h.G.RENDERER_LS_KEYS) ls.set(k, "1");
    for (const k of h.G.RENDERER_SS_KEYS) ss.set(k, "1");
    ls.set("apex26.gfxBackend", "webgpu");
    ls.set("apex26.unrelated", "keep");
    h.G.showUnavailable({ panel: h.byId.nogl });
    buttons(h.byId.nogl).find((b) => b.textContent === label).click();
    assert.deepEqual([...ls.keys()].sort(), ["apex26.gfxBackend", "apex26.unrelated"], label);
    assert.equal(ls.get("apex26.gfxBackend"), pick, label);
    assert.equal(ss.size, 0, label);
    assert.equal(h.win.name, "", label + ": window.name ctx-loss tally cleared");
    assert.equal(h.location.reloads, 1, label);
  }
});

test("readBackend repairs bogus stored values to three and logs a warn", () => {
  const ls = { "apex26.gfxBackend": "bogus" };
  const h = bootPicker({ ls });
  assert.equal(h.G.readBackend(), "three");
  assert.equal(h.G.readBackend(), "three", "second read stays three without extra repair");
  const warns = h.warnRecords();
  assert.equal(warns.length, 1);
  assert.match(warns[0].msg, /Invalid apex26\.gfxBackend bogus/);
});

test("COPY DIAGNOSTICS copies the renderer JSON and reports the outcome", async () => {
  for (const [stored, requested] of [[null, "three"], ["webgpu", "webgpu"], ["bogus", "three"]]) {
    const ls = new Map(stored == null ? [] : [["apex26.gfxBackend", stored]]);
    const h = bootPicker({ ls });
    h.G.showUnavailable({ panel: h.byId.nogl });
    await buttons(h.byId.nogl).find((b) => b.textContent === "COPY DIAGNOSTICS").click();
    await tick();
    assert.equal(h.copied.length, 1);
    assert.deepEqual(JSON.parse(h.copied[0]), {
      renderer: { stored, requested },
      browser: { webgl2API: false, webgpuAPI: false },
    });
    assert.equal(h.copied[0], JSON.stringify(JSON.parse(h.copied[0]), null, 2), "two-space JSON");
    assert.equal(statusLine(h.byId.nogl).textContent, "Renderer diagnostics copied.");
  }
  const fail = bootPicker({ copyOk: false });
  fail.G.showUnavailable({ panel: fail.byId.nogl });
  await buttons(fail.byId.nogl).find((b) => b.textContent === "COPY DIAGNOSTICS").click();
  await tick();
  assert.equal(statusLine(fail.byId.nogl).textContent, "Could not copy diagnostics.");
});

test("HELP opens the help dialog modally, wires close/cancel once, and returns focus", async () => {
  const none = bootPicker();
  none.G.showUnavailable({ panel: none.byId.nogl });
  assert.doesNotThrow(() => buttons(none.byId.nogl).find((b) => b.textContent === "HELP").click());
  const h = bootPicker();
  const helpClose = element("button");
  let closeClicks = 0;
  helpClose.addEventListener("click", () => { closeClicks++; });
  const listeners = {};
  h.helpDialog.addEventListener = (type, fn) => { (listeners[type] || (listeners[type] = [])).push(fn); };
  h.G.showUnavailable({ panel: h.byId.nogl, helpDialog: h.helpDialog, helpClose });
  const help = buttons(h.byId.nogl).find((b) => b.textContent === "HELP");
  help.click();
  assert.equal(h.helpDialog.hidden, false);
  assert.equal(h.helpDialog.open, true);
  assert.equal(h.helpDialog.__apexGraphicsRecoveryWired, true);
  await tick();
  assert.equal(helpClose.focused, true, "close button focused after open");
  help.click();
  assert.equal(listeners.cancel.length, 1, "wired once across opens");
  let prevented = false;
  listeners.cancel[0]({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(closeClicks, 1, "Escape routes through the close button");
  await tick();
  assert.equal(h.helpDialog.hidden, true);
  assert.equal(h.helpDialog.open, false);
  assert.equal(help.focused, true, "focus returns to HELP");
  // Without a close button, cancel closes the dialog directly.
  const bare = bootPicker();
  const bl = {};
  bare.helpDialog.addEventListener = (type, fn) => { (bl[type] || (bl[type] = [])).push(fn); };
  bare.G.showUnavailable({ panel: bare.byId.nogl, helpDialog: bare.helpDialog });
  buttons(bare.byId.nogl).find((b) => b.textContent === "HELP").click();
  bl.cancel[0]({});
  assert.equal(bare.helpDialog.hidden, true);
  assert.equal(bare.helpDialog.open, false);
});

test("DATA HUB success opens the hub and its dialog, then clears the status", async () => {
  const h = bootPicker();
  const order = [];
  const dataDialog = element("dialog");
  const dataClose = element("button");
  h.G.showUnavailable({
    panel: h.byId.nogl, dataDialog, dataClose,
    ensureDataHub: async () => { order.push("ensure"); return true; },
    openDataHub: () => { order.push("open"); },
  });
  const data = dataHubButton(h.byId.nogl);
  const p = data.click();
  assert.equal(data.disabled, true);
  assert.equal(statusLine(h.byId.nogl).textContent, "Loading Data Hub\u2026");
  await p; await tick();
  assert.deepEqual(order, ["ensure", "open"]);
  assert.equal(dataDialog.open, true);
  assert.equal(dataDialog.hidden, false);
  assert.equal(statusLine(h.byId.nogl).textContent, "");
  assert.equal(data.disabled, false);
});

test("in a race, tapping an unavailable WEBGPU flashes UNAVAILABLE without arming the reload prompt (#13501 m1)", () => {
  // Files present, no navigator.gpu: WebGPU is unavailable for the device alone.
  const h = bootPicker({ race: true, roster: { DEFERRED: { three: ["x.js"], webgpu: ["y.js"] } } });
  const rb = element("button", "pm-renderer");
  rb.dataset = {};
  rb.classList = { add() {}, remove() {} };
  assert.equal(h.G.applyBackend("webgpu", rb), false);
  assert.equal(rb.dataset.armed, undefined, "no END THIS RACE prompt for a stop that cannot boot");
  assert.equal(rb.textContent, "RENDERER: WEBGPU (UNAVAILABLE)");
  assert.deepEqual(h.timers, [900], "only the UNAVAILABLE repaint timer, no arm expiry");
  assert.equal(h.location.reloads, 0);
  // An available stop in the same race still asks first.
  assert.equal(h.G.applyBackend("webgl2", rb), false);
  assert.equal(rb.dataset.armed, "1", "an available pick keeps the two-tap race guard");
  assert.equal(rb.textContent, "RENDERER: END THIS RACE & RELOAD?");
  // An unavailable tap after that drops the WEBGL2 confirm instead of leaving it armed.
  assert.equal(h.G.applyBackend("webgpu", rb), false);
  assert.equal(rb.dataset.armed, undefined, "an unavailable tap disarms an earlier pick's prompt");
  assert.equal(rb.dataset.armedFor, undefined);
  assert.equal(h.location.reloads, 0);
});
