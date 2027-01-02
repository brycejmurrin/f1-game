/* Source pin — Learn door sticky footer (#8977 item 7). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const css = fs.readFileSync(path.join(ROOT, "css/menus.css"), "utf8");
const rules = cssRules(css);
const BODY = "#learn > .sheet:not([data-lesson]) > .sheet-body";
const FOOT = '#learn > .sheet:is([data-shape="tall"]):not([data-lesson]) > .sheet-foot';

test("Learn index list ends on the ordinary sheet padding, with no reserve for BACK (#16682)", () => {
  assert.equal(decl(rules, BODY, "padding"), null, "the shared .sheet-body padding applies");
  assert.equal(decl(rules, BODY, "padding-bottom"), null, "BACK has its own row: a reserve is a blank band");
  assert.equal(decl(rules, BODY, "scroll-padding-bottom"), null, "no reserve, so no scroll inset for it");
});

test("Learn tall index pins the foot while the pane scrolls", () => {
  assert.equal(decl(rules, FOOT, "position"), "sticky");
  assert.equal(decl(rules, FOOT, "bottom"), "0");
  assert.match(
    decl(rules, FOOT, "padding-bottom") || "",
    /var\(--safe-b\)/,
    "sticky foot clears the home-indicator inset",
  );
});

test("footer carve stays on #learn in menus.css", () => {
  const block = css.match(/#8977 Learn index[\s\S]*?#learn > \.sheet:is\(\[data-shape="tall"\]\)/);
  assert.ok(block, "annotated learn-door footer block present");
  assert.doesNotMatch(block[0], /#pmsettings|#race-settings|#overlay/,
    "must not retarget another screen's sheet");
});

test("Learn catalog follows menu zoom while framed lessons use unscaled pointer coordinates", () => {
  const dialog = cssRules(fs.readFileSync(path.join(ROOT, "css/dialog-platform.css"), "utf8"));
  const sheet = "#learn > .sheet";
  const lesson = sheet + "[data-lesson]";
  for (const prop of ["zoom", "--sheet-scale"]) {
    assert.equal(decl(dialog, sheet, prop), null, "catalog inherits the common sheet scale");
    assert.equal(decl(dialog, lesson, prop), "1", "only the lesson needs the 1:1 override");
  }
  // At the phone's default 70%, keep the catalog as wide as the Settings sheet.
  const settings = cssRules(fs.readFileSync(path.join(ROOT, "css/settings.css"), "utf8"));
  assert.equal(decl(dialog, sheet, "--sheet-w"), decl(settings, "#pmsettings", "--sheet-w"));
});
