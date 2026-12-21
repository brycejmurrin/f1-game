/* #8977 items 3–6 — career-lane sticky .sheet-foot scroll reserves (css/career.css,
   css/career-experience.css, season-ui ensureRouteCss). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const careerCss = fs.readFileSync(path.join(ROOT, "css/career.css"), "utf8");
const careerXCss = fs.readFileSync(path.join(ROOT, "css/career-experience.css"), "utf8");
const careerRules = cssRules(careerCss);
const careerXRules = cssRules(careerXCss);
const seasonUi = fs.readFileSync(path.join(ROOT, "js/career/season-ui.js"), "utf8");

const PAD = "calc(var(--tap) + var(--pad))";
const PAD_SAFE = "calc(var(--tap) + var(--pad) + var(--safe-b))";

test("stacked career body reserves foot + safe-b (slot picker RECOVER SLOT 3)", () => {
  const body = '#cr-inner:not([data-pair="on"]) > #cr-body';
  assert.equal(decl(careerRules, body, "padding-bottom"), PAD_SAFE);
  assert.equal(decl(careerRules, body, "scroll-padding-bottom"), PAD_SAFE);
});

test("paired hub panes reserve foot height (calendar R13–R16, contract row)", () => {
  const pair = '#cr-inner[data-pair="on"] #cr-left, #cr-inner[data-pair="on"] #cr-right';
  assert.equal(decl(careerRules, pair, "padding-bottom"), PAD);
  assert.equal(decl(careerRules, pair, "scroll-padding-bottom"), PAD);
});

test("Customise Season scroll regions override to tap+pad when career.css loads", () => {
  assert.match(seasonUi, /LazyBundles\.ensureRouteCss\("career"\)/,
    "SeasonUI.open must load career.css so #ss-inner footer pins apply");
  const stacked = '#ss-inner:not([data-pair="on"]) > #ss-body';
  const paired = '#ss-inner[data-pair="on"] :is(#ss-cal, #ss-pool)';
  assert.equal(decl(careerRules, stacked, "padding-bottom"), PAD);
  assert.equal(decl(careerRules, paired, "scroll-padding-bottom"), PAD);
});

test("career guide body and compact jump chips clear BACK (QUALIFYING, UPGRADING)", () => {
  assert.equal(decl(careerRules, "#career-guide .sheet-body", "padding-bottom"), PAD_SAFE);
  const chip = '#career-guide .sheet[data-density="compact"] > #cg-contents a';
  assert.equal(decl(careerRules, chip, "white-space"), "nowrap");
  assert.equal(decl(careerRules, chip, "flex"), "0 0 auto");
});

test("hub experience calendar grid pads past the foot", () => {
  assert.match(decl(careerXRules, "[data-career-part=\"calendar\"]", "padding") || "",
    /var\(--tap\)/, "calendar grid bottom pad includes --tap");
});

test("footer block stays career-lane scoped", () => {
  assert.match(careerCss, /#8977 sticky \.sheet-foot/);
  assert.doesNotMatch(careerCss, /#pmsettings|#race-settings|#howtoplay|#photo-studio/);
});

/* #11130 — the DRIVER CAREER / MY TEAM switch never coexists with two visible
   columns: columns hide only on a TALL unpaired sheet, so the switch hides on
   every other shape (wide stacked at 844x390) and when paired. */
const switchHiders = (sel) => careerRules.filter((r) => r.decls.get("display") === "none"
  && r.selector.split(",").map((s) => s.trim()).includes(sel));

test("#11130 career mode switch hidden whenever the sheet is not tall (both columns render)", () => {
  assert.equal(switchHiders('#cr-inner:not([data-shape="tall"]) #cr-mode-switch').length, 1);
});

test("#11130 career mode switch hidden when the panes pair", () => {
  assert.equal(switchHiders('#cr-inner[data-pair="on"] #cr-mode-switch').length, 1);
});

test("#11130 only the tall unpaired sheet hides a column, so the switch shows only there", () => {
  for (const [mode, col] of [["driver", "#cr-right"], ["myteam", "#cr-left"]]) {
    const sel = `#cr-inner[data-shape="tall"]:not([data-pair="on"])[data-picker-mode="${mode}"] ${col}`;
    assert.equal(switchHiders(sel).length, 1, sel);
  }
  const columnHiders = careerRules.filter((r) => r.decls.get("display") === "none")
    .flatMap((r) => r.selector.split(",").map((s) => s.trim()))
    .filter((s) => /data-picker-mode/.test(s) && /#cr-(left|right)$/.test(s));
  assert.deepEqual(columnHiders.filter((s) => !s.includes('[data-shape="tall"]')), []);
});

// #14170 f36: the hub's pair gate admits Bryce's 852×393 landscape phone (coarse pointer, short side < 600).
test("career hub pair gate admits 852x393 landscape and splits the compact sheet", () => {
  const phone = { width: 852, height: 393, landscape: true, fine: false };
  const holds = (q) => q.replace(/^@media\s*/, "").split(/,\s*(?![^(]*\))/).some((alt) => {
    const tests = [...alt.matchAll(/\(([\w-]+):\s*([\w.]+)\)/g)];
    return tests.length > 0 && tests.every(([, f, v]) => f === "pointer" ? (v === "fine") === phone.fine
      : f === "orientation" ? (v === "landscape") === phone.landscape
      : f === "min-width" ? phone.width >= parseFloat(v) : f === "min-height" ? phone.height >= parseFloat(v) : false);
  });
  const live = careerRules.filter((r) => r.selector === "#cr-inner"
    && r.context.filter((c) => c.startsWith("@media")).every(holds));
  const val = (p) => live.map((r) => r.decls.get(p)).filter(Boolean).at(-1);
  assert.equal(val("--pair-at"), "620px", "852x393 reaches a real --pair-at");
  assert.equal(val("--pair-compact"), "wide", "the compact (393 < 480) short sheet still splits");
});
