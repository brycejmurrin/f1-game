/* Gardener carve #9289 m2/m3: nesting a repeated selector prefix must not change one computed style.
   The pin is the stylesheet FLATTENED the way a browser resolves CSS Nesting: every style rule becomes
   (at-rule chain, full selector, declarations) in cascade order, a nested `& x` / `x` inside a single
   complex parent P reading as `P x` (≡ `:is(P) x`: the same elements, the same specificity). Its sha256 is
   pinned BEFORE the move for the rules the carve touched; the carve passes only if they hash the same after it, so
   a dropped, re-ordered, re-scoped or re-spelt rule fails here.
   Re-pin only on a deliberate style change: `node tests/unit/css-flat-equivalence-9289.test.mjs --print`
   (`--whole <sheet.css>…` also prints a whole sheet's flattened hash, for a carve's before/after). */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { ROOT } from "../helpers/root.mjs";
import { flatRules, stripComments, unnestCss } from "./css-flat.mjs";

const hash = (rules) => crypto.createHash("sha256").update(JSON.stringify(rules)).digest("hex").slice(0, 16);

// The carve's three prefixes (m2) and where each is now written once, as a nesting parent.
const PREFIXES = {
  "css/dialogs.css": ['#pausemenu .sheet[data-density="compact"]', 'body:is([data-density="compact"][data-shape="wide"], [data-pause-short])', ':root[data-pause-layout="compact"]'],
  "css/overlays.css": ['body:is([data-density="compact"][data-shape="wide"], [data-pause-short])'],
};
// The flattened records under those prefixes, pinned on deploy tip 912d964f BEFORE the carve. [records, sha256/16]
// (The carve PR also showed each whole sheet's flattened hash unchanged; only this slice is kept, so an
// unrelated edit to either sheet never trips it.)
const PINS = {
  "css/dialogs.css": [16, "10fbffeae178cee6"],
  "css/overlays.css": [36, "48c83e6d20ebeb08"],   // #14143 (PAUSE LAYOUT help ::after note), #15785 (open-fold tray scroller), #16657 (hidden RESTART: 3 added rules): deliberate re-pins
};
const slice = (f) => flatRules(read(f)).filter((r) => PREFIXES[f].some((p) => r[1] && r[1].includes(p)));

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

if (process.argv.includes("--print")) {
  for (const f of Object.keys(PINS)) { const r = slice(f); console.log(`  "${f}": [${r.length}, "${hash(r)}"],`); }
  if (process.argv.includes("--whole")) for (const f of process.argv.slice(2).filter((a) => a.endsWith(".css"))) { const r = flatRules(read(f)); console.log(`whole ${f}: ${r.length} ${hash(r)}`); }
} else {
  test("the flattener resolves nesting the way the cascade does", () => {
    const a = flatRules('@layer x { body:is([a], [b]) #p { c: 1; } body:is([a], [b]) #p > .s, body:is([a], [b]) #q { d: 2 } }');
    const b = flatRules('@layer x { body:is([a], [b]) { & #p { c: 1; } & #p > .s, #q { d: 2 } } }');
    assert.deepEqual(b, a);
    assert.deepEqual(flatRules(":root:has(> body.x) #p { c: 1 }"), flatRules("body.x { :root:has(> &) #p { c: 1 } }"));
    assert.deepEqual(flatRules(".a, .b { & .c { e: 1 } }"), [["", ":is(.a, .b) .c", ["e: 1"]]]);
    assert.notDeepEqual(flatRules(".a { x: 1 } .b { x: 2 }"), flatRules(".b { x: 2 } .a { x: 1 }"), "order is part of the pin");
    const nested = '@layer c { @media (x) { .p { & .q { a: 1; b: 2 } } } } @layer a, b;';
    assert.deepEqual(flatRules(unnestCss(nested)), flatRules(nested), "unnestCss round-trips");
    assert.match(unnestCss(nested), /\.p \.q \{ a: 1; b: 2; \}/);
  });

  for (const [f, [n, h]] of Object.entries(PINS)) {
    test(`${f}: the pause-compact rules flatten to the pinned cascade (${n} records)`, () => {
      const r = slice(f);
      assert.equal(`${r.length} ${hash(r)}`, `${n} ${h}`,
        `${f}'s pause-compact cascade changed; a deliberate style change re-pins with --print. First records: ${JSON.stringify(r.slice(0, 2))}`);
    });
  }

  test("each pause-compact prefix is written once per sheet, as a nesting parent (#9289 m2: was 46 copies)", () => {
    for (const [f, ps] of Object.entries(PREFIXES)) {
      const css = stripComments(read(f));
      for (const p of ps) assert.equal(css.split(p).length - 1, 1, `${f}: ${p} — nest the new rule under its block, not a fresh copy`);
    }
  });
}
