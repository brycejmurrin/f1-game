/* title-rows.test.mjs — the phone-landscape title is ONE composition (#5199).
   CSS-source pins for the PHONE LANDSCAPE HOME block in css/menu-destinations.css;
   tests/specs/title-fit.spec.js measures the painted rows (1/2/2/2/2/2/3/4 with a mouse or where
   eight 44 px rows fit; under a finger in a shorter box the #5213 floor re-flows them). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const menus = fs.readFileSync(path.join(ROOT, "css/menus.css"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "css/menu-destinations.css"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const start = css.indexOf("PHONE LANDSCAPE HOME (#5199)");
const block = css.slice(css.indexOf("@media (max-height: 519px) and (min-aspect-ratio: 1/1) {", start));

test("the block exists and keys on the layout viewport only", () => {
  assert.ok(start > 0 && block.length > 500, "PHONE LANDSCAPE HOME block present");
  assert.doesNotMatch(block, /data-density|data-home-live|\.desktop/, "no density, scene or desktop gate: one title per phone");
  assert.doesNotMatch(block.replace(/\[data-title-btns="(stack|row)"\]/g, ""), /:not\(\[data-title-(btnw|btns|side)\]/, "a stored layout does not select another composition");
});

// The painted outcome (row counts, the WIDTH split, the UI SIZE and touch floors, a slider stopping at the
// edge) is measured in tests/specs/title-fit.spec.js; source pins for those were cut on 2026-11-10 when the
// tree's assertPins ceiling had three sites left (tests/data/ratchets.json). What stays is the roster of each group.
// phone-shipped-defaults.spec.js exercises Button Style across rotation in a browser.
test("the door roster each row is built from", () => {
  const ids = (group) => [...html.slice(html.indexOf(`<div id="${group}"`)).split("</div>")[0].matchAll(/<button id="(mb-[a-z]+)"([^>]*)>/g)].filter((m) => !/\shidden[\s>]/.test(m[2] + ">") || m[1] === "mb-continue" || m[1] === "mb-phonepad").map((m) => m[1]);
  assert.deepEqual(ids("menu-retention"), ["mb-continue", "mb-daily", "mb-evening", "mb-weekly"]);
  assert.deepEqual(ids("menu-primary"), ["mb-race", "mb-tt", "mb-vs", "mb-season", "mb-practice"]);
  assert.deepEqual(ids("menu-garage"), ["mb-garage"]);
  assert.deepEqual(ids("menu-explore"), ["mb-watch", "mb-data", "mb-learn"]); // static LEARN door (#11854 U1)
  assert.deepEqual(ids("menu-create"), ["mb-photo", "mb-designer", "mb-visual"]);
  assert.deepEqual(ids("menu-secondary"), ["mb-settings", "mb-phonepad", "mb-help", "mb-saves", "mb-paddock"]);
});

test("Learn index reserves scroll space above BACK (#8977 item 7)", () => {
  const rules = cssRules(menus);
  const body = "#learn > .sheet:not([data-lesson]) > .sheet-body";
  const foot = '#learn > .sheet:is([data-shape="tall"]):not([data-lesson]) > .sheet-foot';
  assert.equal(decl(rules, body, "padding-bottom"), "calc(var(--tap)*2 + var(--pad))");
  assert.equal(decl(rules, foot, "position"), "sticky");
});
