/* #8977 item 8 — Settings door index must reserve foot height under #pm-settings-body
   (portrait 390×844, desktop 1280×800). Pins css/settings.css + settings-controls.css. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const settings = fs.readFileSync(path.join(ROOT, "css/settings.css"), "utf8");
const controls = fs.readFileSync(path.join(ROOT, "css/settings-controls.css"), "utf8");
const rules = cssRules(settings);
const PAD = "calc(var(--tap) + var(--pad))";
const PAD_SAFE = "calc(var(--tap) + var(--pad) + var(--safe-b, 0))";
const INDEX = "#pm-settings-index";
const BODY_HOME = "#pmsettings:has(#pm-settings-index:not([hidden])) #pm-settings-body";
const FOOT_HOME = "#pmsettings:has(#pm-settings-index:not([hidden])) #pmsettings-inner > .sheet-foot";

test("settings index pads so the last hub tile can scroll above BACK", () => {
  assert.equal(decl(rules, INDEX, "padding-bottom"), PAD,
    "#pm-settings-index must pad by --tap + --pad so the last door clears .sheet-foot");
  assert.equal(decl(rules, INDEX, "scroll-padding-bottom"), PAD);
  assert.equal(decl(rules, INDEX, "overflow"), null,
    "do not give the nav its own scroller — #pm-settings-body already scrolls");
});

test("open Settings home keeps body scroll-pad (safe-b) and foot tap floor", () => {
  assert.equal(decl(rules, BODY_HOME, "scroll-padding-bottom"), PAD_SAFE);
  assert.equal(decl(rules, FOOT_HOME, "min-height"), "var(--tap)",
    "BACK foot stays at the --tap floor while the index is open");
});

test("sheet body end pad matches scroll-padding for every Settings page", () => {
  const ctl = cssRules(controls);
  assert.equal(decl(ctl, "#pm-settings-body", "padding-bottom"), PAD);
  assert.equal(decl(ctl, "#pm-settings-body", "scroll-padding-bottom"), PAD,
    ".pane scroll-padding-block: var(--gap) is too small for the sticky foot");
});

test("#8977 carve stays Settings index (no foreign selectors)", () => {
  const m = settings.match(/#8977: Settings door index[\s\S]*?#pmsettings-inner > \.sheet-foot\s*\{[^}]*\}/);
  assert.ok(m, "#8977 index block with nav / body / foot selectors");
  assert.doesNotMatch(m[0], /#rs-body|#ps-|#cr-inner|#learn|#cz-body|#pm-panel-a11y/,
    "must not retarget another screen's region");
  assert.match(m[0], /#pm-settings-index/);
  assert.match(m[0], /#pm-settings-body/);
  assert.match(m[0], /\.sheet-foot/);
});