/* ui-fit round 3 — tap floors (settings HUD checklist, photo studio, How to Play)
   and ScrollFade selectors for #cr-body / .td-rail. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { cssRules, decl, declares, rulesFor } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const rd = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
// CSS is read as RULES (tests/helpers/css-rules.mjs), not as text: a raw-file
// regex also matched a commented-out rule and ran across rule boundaries.
const rulesOf = (f) => cssRules(rd(f));

test("ScrollFade SEL includes career body and track-designer rail", () => {
  const fade = rd("js/ui/scroll-fade.js");
  assert.match(fade, /"#cr-body"/, "career hub scroll body");
  assert.match(fade, /"\.td-rail"/, "track designer tool rail");
});

// Opening a <details> grows a pane's scrollHeight with no scroller resize and
// no childList change, so the fade/thumb kept the old length until the next
// scroll. A capture-phase `toggle` (it does not bubble) now schedules a repaint.
test("ScrollFade repaints when a <details> fold toggles (and only for <details>)", () => {
  const docL = [];
  const timers = [];
  const context = {
    Log: { info() {} },
    window: { addEventListener() {} },
    document: {
      readyState: "complete",
      addEventListener: (type, fn, opts) => docL.push({ type, fn, opts }),
      querySelectorAll: () => [],
    },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout() {},
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(rd("js/ui/scroll-fade.js"), context, { filename: absSrc("js/ui/scroll-fade.js") });
  const drain = () => { while (timers.length) timers.shift()(); };
  drain();                                         // init's settle()
  const toggle = docL.find((l) => l.type === "toggle");
  assert.ok(toggle, "a document-level toggle listener exists");
  assert.equal(toggle.opts === true || (toggle.opts && toggle.opts.capture === true), true, "capture: toggle does not bubble");
  toggle.fn({ target: { tagName: "DIALOG" } });
  assert.equal(timers.length, 0, "a popover/dialog toggle is not a fold");
  toggle.fn({ target: { tagName: "DETAILS" } });
  assert.equal(timers.length, 1, "a fold schedules one repaint");
});

// #2325: Data Hub tab/session picks replace a pane's child subtree with no
// resize and no screen flip, so only settle() pruned detached watchers and a
// long visit kept every replaced picker row registered with both observers.
test("ScrollFade prunes detached panes in the coalesced paint pass and re-observes reattached ones", () => {
  const timers = [];
  const observed = new Set();
  let roCallback, moCallback;
  class RO { constructor(cb) { roCallback = cb; } observe(el) { observed.add(el); } unobserve(el) { observed.delete(el); } }
  const moTargets = new Set();
  class MO {
    constructor(cb) { if (!moCallback) moCallback = cb; this.cb = cb; }
    observe(el) { if (this.cb === moCallback) moTargets.add(el); }
    disconnect() { if (this.cb === moCallback) moTargets.clear(); }
  }
  const pane = (name) => ({
    name, isConnected: true, clientHeight: 0, clientWidth: 0,
    closest: () => null, classList: { toggle() {} }, style: { removeProperty() {}, setProperty() {} },
  });
  let live = [];
  const context = {
    Log: { info() {} },
    window: { addEventListener() {} },
    ResizeObserver: RO, MutationObserver: MO,
    document: {
      readyState: "complete",
      addEventListener() {},
      querySelectorAll: (sel) => (/hidden/.test(sel) ? [] : live.slice()),
    },
    getComputedStyle: () => ({ overflowY: "auto", overflowX: "visible", paddingRight: "0" }),
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout() {},
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(rd("js/ui/scroll-fade.js"), context, { filename: absSrc("js/ui/scroll-fade.js") });
  const drain = () => { while (timers.length) timers.shift()(); };
  drain();
  const keep = pane("keep"), row1 = pane("row1");
  live = [keep, row1];
  roCallback(); drain();                       // a mutation paints and watches both
  assert.ok(observed.has(row1) && observed.has(keep));
  // The picker rebuild: row1 leaves the DOM, row2 replaces it. No resize,
  // no hidden flip, no explicit refresh: only the content observer fires.
  row1.isConnected = false;
  const row2 = pane("row2");
  live = [keep, row2];
  moCallback(); drain();
  assert.equal(observed.has(row1), false, "the detached row is unobserved without a resize or refresh");
  assert.equal(moTargets.has(row1), false, "the content observer no longer holds the detached row");
  assert.ok(observed.has(row2) && moTargets.has(row2) && moTargets.has(keep), "survivors and the new row stay observed");
  // A cached pane that comes back must be picked up again.
  row1.isConnected = true;
  live = [keep, row1, row2];
  moCallback(); drain();
  assert.ok(observed.has(row1) && moTargets.has(row1), "a reattached pane is observed again");
});

test("settings HUD checklist floors labels and checkboxes in settings-controls.css", () => {
  const rules = rulesOf("css/settings-controls.css");
  assert.equal(decl(rules, "#pm-hud-details #pm-hud-elements-list label", "min-height"), "var(--tap-paint)",
    "checklist rows paint at --tap-paint");
  const BOX = '#pm-hud-details #pm-hud-elements-list input[type="checkbox"]';
  assert.equal(decl(rules, BOX, "min-width"), "20px", "checkbox width floor ≥20px");
  assert.equal(decl(rules, BOX, "min-height"), "20px", "checkbox height floor ≥20px");
  assert.ok(
    declares(rules, /^#pm-hud-details #pm-hidehud:has\(select:disabled\) > div > /, "border-style", "dashed")
      && declares(rules, /^#pm-hud-details #pm-hidehud:has\(select:disabled\) > div > /, "opacity", /^0?\.\d+$/),
    "race-only HUD row has a clearer disabled plate (dashed border, dimmed controls)",
  );
});

test("photo studio compact / coarse controls use --tap-paint", () => {
  const rules = rulesOf("css/photo-studio.css");
  assert.equal(
    decl(rules, /^#ps-panel button:not\(\.bigbtn\):not\(\[data-step\]\)(,|$)/, "min-height", { context: /^@media \(pointer: coarse\)$/ }),
    "var(--tap-paint)",
    "coarse pointer buttons floor at --tap-paint",
  );
  assert.equal(
    decl(rules, /^body\[data-density="compact"\] #ps-panel button:not\(\.bigbtn\):not\(\[data-step\]\)(,|$)/, "min-height"),
    "var(--tap-paint)",
    "compact density buttons floor at --tap-paint",
  );
});

test("How to Play compact section chips floor at --tap-paint", () => {
  const rules = rulesOf("css/overlays.css");
  const SEL = '#howtoplay-inner[data-density="compact"] #htp-contents a';
  assert.equal(decl(rules, SEL, "min-height"), "max(var(--tap-paint), 1lh)",
    "compact htp section links use --tap-paint not a hard 44px");
  const hard = rules.filter((r) => r.selector === SEL).flatMap((r) => [...r.decls].filter(([, v]) => /\b44px\b/.test(v)));
  assert.deepEqual(hard, [], "no hard-coded 44px floor on compact htp chips");
});

test("compact short-viewport sheets re-derive --tap-paint against the paint zoom", () => {
  // Ship #1346 names the painted zoom --_sheet-z (also pinned in
  // ui-improve-pass.test.mjs). Pin :where(…) form to match css/menus.css.
  const rules = rulesOf("css/menus.css");
  const SEL = ':where(body[data-density="compact"]) .sheet';
  assert.equal(decl(rules, SEL, "--_sheet-z"), "min(var(--sheet-scale, var(--ui-scale)), var(--ui-compact-scale))",
    "compact .sheet names the capped paint scale (--_sheet-z)");
  assert.equal(decl(rules, SEL, "zoom"), "var(--_sheet-z)", "compact .sheet zooms by --_sheet-z");
  assert.equal(decl(rules, SEL, "--tap-paint"), "max(24px, calc(var(--tap-paint-at) / var(--_sheet-z)))",
    "compact .sheet divides --tap-paint by the paint scale, not bare --ui-scale");
});

// HOW TO PLAY on a short phone-landscape sheet (#12238).
// On a compact (short) landscape sheet the title, the section strip and the head-parked CLOSE share ONE chrome row
// (css/dialogs.css), so the reading pane owns every other pixel. The tall (portrait) and wide-rail shapes keep their
// own placement. Measured in Chromium on Bryce's live profile (scratch probe, PR body):
// 852x344 compact  body 194 -> 248 of a 315 px sheet (0.62 -> 0.79)
// 852x283 compact  body 134 -> 188 of 255 (0.53 -> 0.74)
// 852x393 wide     body 268 of 365 (0.73, unchanged); 393x852 and 1728x1117 unchanged.
// This file pins the structure statically and checks the row budget against the phone windows; the pixel proof is the
// layout-audit `howtoplay` cell on the PR.

const htpRules = cssRules(fs.readFileSync(path.join(ROOT, "css/dialogs.css"), "utf8"));
const phoneWindows = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/phone-windows.json"), "utf8")).windows;
const PRE = '#howtoplay #howtoplay-inner[data-density="compact"]:not([data-shape="tall"])';
const LONE = ":is(button, a):only-child";
const one = (sel) => {
  const hit = rulesFor(htpRules, sel);
  assert.equal(hit.length, 1, `exactly one rule for ${sel}`);
  assert.deepEqual(hit[0].context, ["@layer overlays"], `${sel} sits in @layer overlays (beats overlays.css by specificity)`);
  return hit[0].decls;
};

test("compact HOW TO PLAY: two grid rows, chrome in row 1, the body owns row 2", () => {
  const sheet = one(`${PRE}:has(> .sheet-foot > ${LONE})`);
  assert.equal(sheet.get("grid-template-rows"), "auto minmax(0, 1fr)", "one chrome row + the reading pane");
  assert.equal(sheet.get("grid-template-columns"), "auto minmax(0, 1fr) auto", "title | strip | CLOSE");
  const head = one(`${PRE} > .sheet-head:has(~ .sheet-foot > ${LONE})`);
  const nav = one(`${PRE} > #htp-contents:has(~ .sheet-foot > ${LONE})`);
  const foot = one(`${PRE} > .sheet-foot:has(> ${LONE})`);
  const body = one(`${PRE} > .sheet-body:has(~ .sheet-foot > ${LONE})`);
  for (const [name, d, col] of [["head", head, "1"], ["strip", nav, "2"], ["CLOSE", foot, "3"]]) {
    assert.equal(d.get("grid-row"), "1", `${name} in the chrome row`);
    assert.equal(d.get("grid-column"), col, `${name} column`);
  }
  assert.equal(body.get("grid-row"), "2");
  assert.equal(body.get("grid-column"), "1 / -1", "the body spans the full width");
  assert.equal(head.get("flex-wrap"), "nowrap", "the title never wraps into a second chrome line");
});

test("compact HOW TO PLAY: no tap target is shrunk", () => {
  for (const r of rulesFor(htpRules, /#howtoplay-inner/)) {
    for (const p of ["min-height", "height", "max-height", "font-size", "zoom"]) {
      assert.ok(!r.decls.has(p), `${r.selector} must not set ${p}: chips and CLOSE keep the --tap floor`);
    }
  }
});

test("row budget from the CSS: the body is >= 40% of the sheet at 852x344 and 852x393", () => {
  // Chrome rows are READ from the compact grid (every `auto` track but the 1fr body); each is at most 1.5 taps
  // (44 px CSS tap; measured 65 px row = 1.48 taps). A second chrome row here (the pre-#12238 strip row) fails 344.
  // The wide 393 sheet keeps a thin head (< 1 tap) and the CLOSE foot. Sheet = window minus 8 px top, inset bottom.
  const TAP = 44, ROW = TAP * 1.5;
  const rows = one(`${PRE}:has(> .sheet-foot > ${LONE})`).get("grid-template-rows").split(/\s+(?![^(]*\))/);
  const chromeRows = rows.filter((t) => t === "auto").length;
  assert.equal(chromeRows, rows.length - 1, "every non-body track is chrome");
  const sheetH = (h, bottom) => h - 8 - Math.max(bottom, 8);
  const cases = [
    { name: "852x344 compact", h: 344, bottom: phoneWindows.safari.insets.bottom, chrome: chromeRows * ROW, need: 0.7 },
    { name: "852x393 wide", h: phoneWindows.standalone.height, bottom: phoneWindows.standalone.insets.bottom, chrome: TAP + ROW, need: 0.4 },
  ];
  for (const c of cases) {
    const s = sheetH(c.h, c.bottom);
    assert.ok((s - c.chrome) / s >= c.need, `${c.name}: body ${(s - c.chrome).toFixed(0)} of ${s} px`);
  }
});
