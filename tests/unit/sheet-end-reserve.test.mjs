/* Source pin — a sheet body that ends on the sheet's rounded edge keeps its last row clear of it (#13404).
   On a short landscape window the lone BACK/CLOSE rides in the head (#5215), so the body is the sheet's LAST row:
   Duel Vettel/Mansell and Team Legends sat flush on the rounded bottom edge. Probe: 852x393 standalone. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/components.css"), "utf8"));
const LONE = ".sheet:has(> .sheet-foot > :is(button, a):only-child):not(:has(> :nth-child(4 of :not(nav))))";
const BODY = `${LONE} > .sheet-body`;
const RESERVE = "max(var(--r-lg), calc(var(--pad) * 0.5))";

test("lone-exit body is the last row and reserves the corner radius below its last row", () => {
  assert.equal(decl(rules, BODY, "grid-row"), "2");
  assert.equal(decl(rules, BODY, "padding-bottom"), RESERVE);
  assert.equal(decl(rules, BODY, "scroll-padding-bottom"), RESERVE);
});

test("the reserve outranks the compact sheet's thin body padding", () => {
  // .sheet[data-density="compact"] .sheet-body is (0,3,0); the lone-exit body (0,5,2) wins in the same layer.
  assert.equal(decl(rules, '.sheet[data-density="compact"] .sheet-body', "padding-bottom"), "calc(var(--pad) * 0.25)");
});
