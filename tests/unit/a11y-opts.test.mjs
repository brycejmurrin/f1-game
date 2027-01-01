import { GAME_REL } from "../helpers/game-source.mjs";
/* a11y-opts — SETTINGS › ACCESSIBILITY: reduce motion / focus / colourblind cues.
 *
 * Run: node --test tests/unit/a11y-opts.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";

import { ROOT } from "../helpers/root.mjs";
const FILE = "js/ui/a11y-opts.js";
const SRC = fs.readFileSync(path.join(ROOT, FILE), "utf8").replace(/^const\b/gm, "var");
const TITLE = fs.readFileSync(path.join(ROOT, "js/ui/title-fx.js"), "utf8").replace(/^const\b/gm, "var");
const APPEARANCE = fs.readFileSync(path.join(ROOT, "js/ui/appearance-opts.js"), "utf8").replace(/^const\b/gm, "var");
const ROW = "js/ui/setting-row.js";
const SHELL = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const EXPORT = fs.readFileSync(path.join(ROOT, "js/ui/settings-export.js"), "utf8");
const MANIFEST = fs.readFileSync(path.join(ROOT, "tools/manifest.cjs"), "utf8");
const TOKENS = fs.readFileSync(path.join(ROOT, "css/tokens.css"), "utf8");

function el(id) {
  const attrs = new Map();
  const children = [];
  const e = {
    id, tagName: "DIV", hidden: false, parentNode: null, children,
    className: "", textContent: "", _handlers: {},
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    hasAttribute(k) { return attrs.has(k); },
    querySelector(sel) {
      if (sel === "select") return children.find((c) => c.tagName === "SELECT")
        || [...children].flatMap((c) => c.children || []).find((c) => c && c.tagName === "SELECT") || null;
      return null;
    },
    appendChild(n) { children.push(n); n.parentNode = this; return n; },
    insertBefore(n, ref) {
      const i = ref ? children.indexOf(ref) : -1;
      if (i < 0) children.push(n); else children.splice(i, 0, n);
      n.parentNode = this;
      return n;
    },
  };
  return e;
}

function load({ stored = {}, osReduce = false, readyState = "complete", withInput = false, realRows = false, appearance = false } = {}) {
  const written = {};
  const holds = [];   // withInput: every Input.setHoldMode the module makes
  const wired = [];
  const ids = new Map();
  const panel = el("pm-panel-a11y");
  ids.set("pm-panel-a11y", panel);
  const html = { dataset: {} };
  const document = {
    readyState, documentElement: html, visibilityState: "visible", _handlers: {},
    getElementById: (id) => ids.get(id) || null,
    addEventListener(ev, fn) { this._handlers[ev] = fn; },
    createElement: (tag) => {
      const n = el(tag);
      n.tagName = String(tag).toUpperCase();
      return n;
    },
  };
  function build(id, labelText, values) {
    const row = document.createElement("div");
    row.id = id;
    const sel = document.createElement("select");
    sel.id = id + "-sel";
    sel.tagName = "SELECT";
    row.appendChild(sel);
    ids.set(id, row);
    ids.set(id + "-sel", sel);
    return { row, control: sel, values };
  }
  const timers = new Map();
  let nextTimer = 1;
  const sb = {
    Math, console, Object, Array, JSON, String, Number,
    setTimeout: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    GameStore: { store: {
      get: (k, d) => (k in stored ? stored[k] : d),
      set: (k, v) => { written[k] = v; stored[k] = v; },
    } },
    SettingRow: {
      build,
      wire: (id, spec) => { wired.push({ id, spec }); ids.get(id)._spec = spec; },
      paint: () => {},
    },
    document, window: {
      matchMedia: () => ({
        matches: osReduce,
        addEventListener() {},
      }),
    },
  };
  sb.window.document = document;
  sb.window.matchMedia = () => ({
    matches: osReduce,
    addEventListener() {},
  });
  if (withInput) sb.Input = { setHoldMode: (m) => holds.push(JSON.parse(JSON.stringify(m))) };
  const ctx = vm.createContext(sb);
  const dom = realRows ? makeDom({ readyState }) : null;
  if (dom) {
    dom.byId("pm-panel-a11y");
    const lookup = dom.document.getElementById;
    dom.document.getElementById = (id) => dom.has(id) ? lookup(id) : null;
    dom.document.documentElement.dataset = html.dataset;
    dom.document.visibilityState = "visible";
    ctx.document = dom.document;
    ctx.window.document = dom.document;
    vm.runInContext(fs.readFileSync(path.join(ROOT, ROW), "utf8"), ctx, { filename: absSrc(ROW) });
    ctx.SettingRow = ctx.window.SettingRow;
  }
  seedDom(ctx);   // focus / cues / hold tokens go through Dom.oneOf at eval
  if (withInput) vm.runInContext(fs.readFileSync(path.join(ROOT, "js/input/bindings.js"), "utf8"), ctx, { filename: absSrc("js/input/bindings.js") });
  vm.runInContext(TITLE, ctx, { filename: absSrc("js/ui/title-fx.js") });
  vm.runInContext(SRC, ctx, { filename: absSrc(FILE) });
  if (appearance) {
    Object.assign(html, { style: { setProperty() {}, removeProperty() {} },
      getAttribute: () => null, setAttribute() {}, removeAttribute() {} });
    const CVD = "js/ui/cvd-palette.js";
    vm.runInContext(fs.readFileSync(path.join(ROOT, CVD), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc(CVD) });
    vm.runInContext(APPEARANCE, ctx, { filename: absSrc("js/ui/appearance-opts.js") });
  }
  return {
    // The public surface plus the panel internals behind the _test seam (#12511).
    A: ((a) => Object.assign({}, a, a._test))(vm.runInContext("A11yOpts", ctx)),
    T: vm.runInContext("TitleFx", ctx),
    Ap: appearance ? vm.runInContext("AppearanceOpts", ctx) : null,
    html, written, wired, ids, panel, document, stored, holds, dom,
  };
}

test("shell declares ACCESSIBILITY door + empty panel; MOTION left Appearance", () => {
  assert.ok(SHELL.includes('id="pm-panel-a11y"'));
  assert.ok(SHELL.includes("ACCESSIBILITY"));
  assert.ok(!SHELL.includes('id="pm-motion"'), "motion row is runtime-built in the a11y panel");
  assert.ok(MANIFEST.includes("js/ui/a11y-opts.js"));
});

test("export SPEC lists motion/focusRing/cbCues/holdMode under a11y", () => {
  assert.match(EXPORT, /k:\s*"motion"[\s\S]*?group:\s*"a11y"/);
  assert.match(EXPORT, /k:\s*"focusRing"[\s\S]*?group:\s*"a11y"/);
  assert.match(EXPORT, /k:\s*"cbCues"[\s\S]*?group:\s*"a11y"/);
  assert.match(EXPORT, /k:\s*"holdMode"[\s\S]*?group:\s*"a11y"/);
});

test("high focus is the default and stamps data-focus", () => {
  const { html, A } = load({ readyState: "loading" });
  assert.equal(A.focusRing(), "high");
  assert.equal(html.dataset.focus, "high");
  A.setFocus("standard");
  assert.equal(html.dataset.focus, undefined);
});

test("colourblind help mentions race HUD cues", () => {
  const { panel, A } = load();
  A.mountPanel();
  const help = panel.children.find((n) => n.id === "pm-cbcues-help");
  assert.ok(help);
  assert.ok(/race HUD/i.test(help.textContent));
  assert.equal(help.textContent.includes("COLOUR VISION"), true, "#6907 names the other setting");
  assert.doesNotMatch(help.textContent, /follow-up|still under APPEARANCE/i);
});

test("colourblind cues default to auto; on stamps data-cb-cues", () => {
  const { html, A } = load({ readyState: "loading" });
  assert.equal(A.cbCues(), "auto");
  assert.equal(html.dataset.cbCues, undefined);
  A.setCb("on");
  assert.equal(html.dataset.cbCues, "on");
  assert.equal(A.compoundLetter("SOFT"), "S");
  assert.equal(A.compoundLetter("MEDIUM"), "M");
  assert.equal(A.compoundLetter("HARD"), "H");
  assert.equal(A.compoundLetter("INTERMEDIATE"), "I");
  assert.equal(A.compoundLetter("WET"), "W");
});

test("REDUCE MOTION AUTO follows OS; ON always; OFF overrides OS", () => {
  assert.equal(load({ osReduce: true }).T.mode(), "reduce");
  assert.equal(load({ osReduce: true, stored: { motion: "off" } }).T.mode(), "on");
  assert.equal(load({ osReduce: false, stored: { motion: "reduce" } }).T.mode(), "reduce");
  assert.equal(load({ osReduce: true, stored: { motion: "auto" } }).T.mode(), "reduce");
  assert.equal(load({ stored: { motion: "on" } }).T.choice(), "auto", "legacy MOTION: ON → AUTO");
});

test("#16212 P2: a screen swap follows REDUCE MOTION, and OFF wins over the device", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/ui/select-screen.js"), "utf8");
  const begin = src.indexOf("const vtReduce ="), end = src.indexOf("// Full-screen team picker", begin);
  assert.ok(begin >= 0 && end > begin);
  for (const phone of [false, true]) {
    const swap = (osReduce, motion) => {
      const { T } = load({ osReduce, stored: { motion } });
      const seen = { snapshots: 0, fades: 0, swaps: 0 };
      const screen = { animate() { seen.fades++; } };
      const ctx = vm.createContext({
        TitleFx: T, setTimeout() {},
        window: { matchMedia: (q) => ({ matches: /reduced-motion/.test(q) ? osReduce : phone }) },
        document: {
          documentElement: { dataset: T.mode() === "reduce" ? { motion: "reduce" } : {} },
          querySelectorAll: () => (seen.swaps ? [screen] : []),
          startViewTransition(run) { seen.snapshots++; run(); return {}; },
        },
      });
      vm.runInContext(src.slice(begin, end) + ";globalThis.swap = vt;", ctx, { filename: absSrc("js/ui/select-screen.js") });
      ctx.swap(() => { seen.swaps++; });
      assert.equal(seen.swaps, 1, "the screen changes exactly once");
      return seen;
    };
    const none = { snapshots: 0, fades: 0, swaps: 1 }, fade = { snapshots: 0, fades: 1, swaps: 1 };
    const who = phone ? "phone" : "desktop";
    assert.deepEqual(swap(true, "auto"), none, who + ": AUTO follows the device");
    assert.deepEqual(swap(true, "reduce"), none, who + ": ON");
    assert.deepEqual(swap(false, "reduce"), none, who + ": ON without the device setting");
    // Not a snapshot: css/tokens.css cancels ::view-transition under the device setting, so only the fade is visible.
    assert.deepEqual(swap(true, "off"), fade, who + ": OFF wins over the device");
    assert.deepEqual(swap(false, "auto"), phone ? fade : { snapshots: 1, fades: 0, swaps: 1 }, who + ": no request for less motion");
  }
});

test("#16212 P3: LOOK BACK help says what it does and names the latch that replaces it", () => {
  const { panel, A } = load();
  A.mountPanel();
  const help = panel.children.find((n) => n.id === "pm-hold-lookback-help");
  const has = (s) => help.textContent.includes(s);
  assert.deepEqual([has("mirror"), has("look behind"), has("LOOK BACK LATCH")], [false, true, true], help.textContent);
});

test("REDUCE MOTION exposes its current choice on a button and repaints with TitleFx", () => {
  const { A, T, dom } = load({ realRows: true });
  const cycle = dom.byId("pm-motion-sel");
  const model = dom.byId("pm-motion-model");
  assert.equal(cycle.tagName, "INPUT");
  assert.equal(cycle.type, "button");
  assert.equal(model.hidden, true);
  assert.equal(cycle.getAttribute("aria-describedby"), "pm-motion-help");
  assert.equal(cycle.getAttribute("aria-label"), "REDUCE MOTION: AUTO");

  A.wireRows();
  cycle.click();
  assert.equal(T.choice(), "reduce", "one activation advances one choice after rewiring");
  assert.equal(cycle.getAttribute("aria-label"), "REDUCE MOTION: ON");
  dom.dispatch(cycle, { type: "keydown", key: "ArrowLeft" });
  assert.equal(T.choice(), "auto");
  T.setChoice("off");
  assert.equal(cycle.value, "OFF");
  assert.equal(cycle.getAttribute("aria-label"), "REDUCE MOTION: OFF");
  assert.equal(model.value, "off");
});

test("game-world, minimap and input-trace motion follow the resolved accessibility choice live", () => {
  for (const [file, name] of [
    [GAME_REL, "motionReduced"], ["js/ui/hud.js", "motionReduced"], ["js/ui/hud-inputs.js", "reduced"],
    ["js/camera/flyby-seq.js", "reducedMotion"], ["js/car/cockpit-rig.js", "_retroMotionReduced"],
    ["js/car/car-draw.js", "motionReduced"], ["js/ui/visual-shift-cues.js", "motionReduced"],
    ["js/ui/appearance-studio-ui.js", "motionReduced"], ["js/ui/appearance-studio.js", "motionReduced"],
    ["js/data/schedule.js", "motionReduced"],
  ]) {
    const source = fs.readFileSync(path.join(ROOT, file), "utf8");
    const helper = fnSource(source, "function " + name + "()");
    for (const osReduce of [false, true]) {
      const { T, stored, html, document } = load({ osReduce });
      const mq = { matches: osReduce };
      const ctx = vm.createContext({
        TitleFx: T, document, doc: document, _mq: mq, _rmq: mq, _reduceMq: mq, _retroRmq: mq,
        matchMedia: () => mq, window: { matchMedia: () => mq, document },
      });
      vm.runInContext(helper, ctx, { filename: absSrc(file) });
      for (const choice of ["auto", "reduce", "off", "auto"]) {
        stored.motion = choice;
        assert.equal(vm.runInContext(name + "()", ctx, { filename: "motion-preference-probe" }), T.mode() === "reduce", file + ": " + choice + ", OS=" + osReduce);
      }
      // In small/early-boot harnesses TitleFx may be absent; retain the OS/DOM fallback.
      delete ctx.TitleFx;
      html.dataset.motion = undefined;
      assert.equal(vm.runInContext(name + "()", ctx, { filename: "motion-preference-probe" }), osReduce, file + ": OS fallback");
      html.dataset.motion = "reduce";
      mq.matches = false;
      assert.equal(vm.runInContext(name + "()", ctx, { filename: "motion-preference-probe" }), true, file + ": DOM fallback");
    }
  }
});

test("panel mounts five rows and wires them", () => {
  const { wired, ids, A, T, written } = load();
  assert.ok(ids.get("pm-motion"));
  assert.ok(ids.get("pm-focus"));
  assert.ok(ids.get("pm-cbcues"));
  assert.ok(ids.get("pm-hold-throttle"));
  assert.ok(ids.get("pm-hold-lookback"));
  const idsWired = wired.map((w) => w.id).sort();
  assert.deepEqual(idsWired, ["pm-cbcues", "pm-focus", "pm-hold-lookback", "pm-hold-throttle", "pm-motion"]);
  ids.get("pm-motion")._spec.write("reduce");
  assert.equal(T.choice(), "reduce");
  ids.get("pm-focus")._spec.write("standard");
  assert.equal(A.focusRing(), "standard");
  ids.get("pm-cbcues")._spec.write("on");
  assert.equal(A.cbCues(), "on");
  ids.get("pm-hold-throttle")._spec.write("toggle");
  assert.equal(A.holdMode().throttle, "toggle");
  assert.equal(written.holdMode.throttle, "toggle");
  assert.equal(written.holdMode.lookBack, "hold");
  // #8334 row 8: the region names itself with its own heading, not SETTINGS.
  const panel = ids.get("pm-panel-a11y");
  const heading = panel.children.find((n) => n.tagName === "H3");
  assert.equal(heading.id, "pm-a11y-h");
  assert.equal(heading.textContent, "ACCESSIBILITY");
  assert.equal(panel.getAttribute("aria-labelledby"), "pm-a11y-h");
});

test("a HOLD/TOGGLE choice reaches Input and survives a reload (B·H11 settings audit)", () => {
  const a = load({ withInput: true });
  a.ids.get("pm-hold-throttle")._spec.write("toggle");
  assert.deepEqual(a.holds.at(-1), { throttle: "toggle", lookBack: "hold" }, "applied to Input at once");
  const b = load({ withInput: true, stored: { holdMode: a.written.holdMode } });
  assert.equal(b.A.holdMode().throttle, "toggle", "a fresh boot reads it back");
  assert.deepEqual(b.holds.at(-1), { throttle: "toggle", lookBack: "hold" }, "and hands it to Input");
  const c = load({ withInput: true, stored: { holdMode: { throttle: "sideways", lookBack: 3 } } });
  assert.deepEqual(JSON.parse(JSON.stringify(c.A.holdMode())), { throttle: "hold", lookBack: "hold" }, "junk falls back to HOLD");
});

test("HIGH focus CSS keys off data-focus", () => {
  assert.match(TOKENS, /:root\[data-focus="high"\] :focus-visible/);
});

test("#6907 AUTO cues follow COLOUR VISION; explicit ON/OFF wins", () => {
  const auto = load({ stored: { cvdMode: "deutan" }, readyState: "loading" });
  assert.equal(auto.A.cbCues(), "auto");
  assert.equal(auto.A.cuesOn(), true, "CVD mode + auto → on");
  assert.equal(auto.html.dataset.cbCues, "on");
  auto.stored.cvdMode = "off";
  auto.A.applyCb();
  assert.equal(auto.A.cuesOn(), false, "CVD off + auto → off");
  assert.equal(auto.html.dataset.cbCues, undefined);
  const off = load({ stored: { cvdMode: "tritan", cbCues: "off" }, readyState: "loading" });
  assert.equal(off.A.cuesOn(), false, "explicit OFF beats CVD on");
  assert.equal(off.html.dataset.cbCues, undefined);
  const on = load({ stored: { cvdMode: "off", cbCues: "on" }, readyState: "loading" });
  assert.equal(on.A.cuesOn(), true, "explicit ON with CVD off");
});

// appearance-opts is the only caller that repaints the cues mid-session.
test("picking or restoring COLOUR VISION updates data-cb-cues at once", () => {
  const { html, Ap, stored } = load({ appearance: true, readyState: "loading" });
  assert.equal(html.dataset.cbCues, undefined);
  Ap.setCvdMode("deutan");
  assert.equal(html.dataset.cbCues, "on", "setCvdMode deutan");
  Ap.setCvdMode("off");
  assert.equal(html.dataset.cbCues, undefined, "setCvdMode off");
  for (const [mode, cues] of [["deutan", "on"], ["off", undefined]]) {
    stored.cvdMode = mode; // restore() leaves persistence to its caller
    Ap.restore({ cvdMode: mode });
    assert.equal(html.dataset.cbCues, cues, "restore " + mode);
  }
});
