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
  assert.deepEqual(ids("menu-retention"), ["mb-daily", "mb-evening", "mb-weekly"]);
  // CONTINUE sits in the hero row beside CAREER MODES, not in the challenge row (#14215).
  const hero = html.slice(html.indexOf('<div id="menu-hero"'), html.indexOf('<div id="menu-retention"'));
  assert.deepEqual([...hero.matchAll(/<button id="(mb-[a-z]+)"/g)].map((m) => m[1]), ["mb-career", "mb-continue"]);
  assert.deepEqual(ids("menu-primary"), ["mb-race", "mb-tt", "mb-vs", "mb-season", "mb-practice"]);
  assert.deepEqual(ids("menu-garage"), ["mb-garage"]);
  assert.deepEqual(ids("menu-explore"), ["mb-watch", "mb-data", "mb-learn"]); // static LEARN door (#11854 U1)
  assert.deepEqual(ids("menu-create"), ["mb-photo", "mb-designer", "mb-visual"]);
  assert.deepEqual(ids("menu-secondary"), ["mb-settings", "mb-phonepad", "mb-help", "mb-saves", "mb-paddock"]);
});

// #14215 (archive#117 f35): the today row truncated, split "·" segments mid-word and drew ~6 px icons.
test("title subtitles break between segments and title icons keep a 1em floor", () => {
  const rules = cssRules(menus + "\n" + css);
  const subs = rules.filter((r) => r.selector.includes(".mb-sub"));
  assert.ok(subs.length > 5, "precondition: the .mb-sub rules were read");
  for (const r of subs) {
    assert.notEqual(r.decls.get("overflow-wrap"), "anywhere", `${r.selector}: overflow-wrap:anywhere breaks inside a segment`);
  }
  const seg = rules.find((r) => r.selector === "#menu-buttons .mb-sub .mb-seg");
  assert.equal(seg?.decls.get("white-space"), "nowrap", "each \u00b7 segment is a nowrap span");
  const em = (v) => { const m = /^([\d.]+)em$/.exec(String(v).trim()); return m ? Number(m[1]) : null; };
  const icons = rules.filter((r) => r.selector.includes(".btn-ico") && /#menu-|#mb-/.test(r.selector));
  assert.ok(icons.length > 5, "precondition: the title icon rules were read");
  for (const r of icons) {
    for (const prop of ["width", "height"]) {
      const v = r.decls.get(prop);
      if (v == null) continue;
      assert.ok(em(v) != null && em(v) >= 1, `${r.selector}: ${prop} ${v} is under the 1em icon floor`);
    }
  }
  assert.doesNotMatch(css, /--home-ico/, "no per-row icon shrink token");
});

test("Learn index keeps no reserve under its last door, and its foot stays sticky (#8977 item 7, #16682)", () => {
  const rules = cssRules(menus);
  const body = "#learn > .sheet:not([data-lesson]) > .sheet-body";
  const foot = '#learn > .sheet:is([data-shape="tall"]):not([data-lesson]) > .sheet-foot';
  assert.equal(decl(rules, body, "padding-bottom"), null);
  assert.equal(decl(rules, foot, "position"), "sticky");
});
