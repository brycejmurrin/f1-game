/* Source pin — a sheet body that ends on the sheet's rounded edge keeps its last row clear of it (#13404).
   On a short landscape window the lone BACK/CLOSE rides in the head (#5215), so the body is the sheet's LAST row:
   Duel Vettel/Mansell and Team Legends sat flush on the rounded bottom edge. Probe: 852x393 standalone. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cssRules, decl, ruleFor } from "../helpers/css-rules.mjs";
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

/* Selectors-4 specificity [id, class, type]: :is/:not/:has take their most specific argument, :nth-child(An+B of S)
   is one pseudo-class plus S's. Enough for the two selectors below; not a general parser. */
function specificity(sel) {
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const max = (list) => list.reduce((m, s) => (cmp(s, m) > 0 ? s : m), [0, 0, 0]);
  let out = [0, 0, 0];
  let i = 0;
  const args = () => {   // read a balanced (...) at i, return its inner text
    const start = ++i;
    for (let depth = 1; depth; i++) depth += sel[i] === "(" ? 1 : sel[i] === ")" ? -1 : 0;
    return sel.slice(start, i - 1);
  };
  const splitTop = (s) => {
    const parts = []; let depth = 0, cur = "";
    for (const ch of s) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && !depth) { parts.push(cur); cur = ""; } else cur += ch; }
    return parts.concat(cur);
  };
  while (i < sel.length) {
    const ch = sel[i];
    if (ch === "#") { out = add(out, [1, 0, 0]); i++; while (/[\w-]/.test(sel[i] || "")) i++; }
    else if (ch === ".") { out = add(out, [0, 1, 0]); i++; while (/[\w-]/.test(sel[i] || "")) i++; }
    else if (ch === "[") { out = add(out, [0, 1, 0]); i = sel.indexOf("]", i) + 1; }
    else if (ch === ":") {
      const m = /^:([\w-]+)/.exec(sel.slice(i)); i += m[0].length;
      const inner = sel[i] === "(" ? args() : null;
      if (["is", "not", "has"].includes(m[1])) out = add(out, max(splitTop(inner).map((s) => specificity(s.trim()))));
      else if (inner && / of /.test(inner)) out = add(add(out, [0, 1, 0]), specificity(inner.split(/ of /)[1]));
      else out = add(out, [0, 1, 0]);
    } else if (/[a-zA-Z]/.test(ch)) { out = add(out, [0, 0, 1]); while (/[\w-]/.test(sel[i] || "")) i++; }
    else i++;
  }
  return out;
}
function cmp(a, b) { return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]; }

test("the reserve outranks the compact sheet's thin body padding", () => {
  const COMPACT = '.sheet[data-density="compact"] .sheet-body';
  const compact = ruleFor(rules, COMPACT, "padding-bottom");
  const lone = ruleFor(rules, BODY, "padding-bottom");
  assert.equal(compact.decls.get("padding-bottom"), "calc(var(--pad) * 0.25)");
  // Same cascade layer, so specificity alone orders them (source order would only break a tie).
  const layer = (r) => r.context.filter((c) => c.startsWith("@layer")).join(" > ");
  assert.equal(layer(lone), layer(compact));
  assert.deepEqual(specificity(COMPACT), [0, 3, 0]);
  assert.ok(cmp(specificity(BODY), specificity(COMPACT)) > 0,
    `lone-exit body ${specificity(BODY)} must outrank compact ${specificity(COMPACT)}`);
});
