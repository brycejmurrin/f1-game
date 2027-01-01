/* Source pin — a sheet body that ends on the sheet's rounded edge keeps its last row clear of it (#13404).
   On a short landscape window the lone BACK/CLOSE rides in the head (#5215), so the body is the sheet's LAST row:
   Duel Vettel/Mansell and Team Legends sat flush on the rounded bottom edge. Probe: 852x393 standalone. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cssRules, decl, ruleFor } from "../helpers/css-rules.mjs";
import { ROOT } from "../helpers/root.mjs";

const css = fs.readFileSync(path.join(ROOT, "css/components.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const flat = cssRules(css);
const LONE_EXIT = ":is(button, a):not([hidden]):where(:nth-child(1 of :not([hidden])):nth-last-child(1 of :not([hidden])))";
// Not #cr-inner: CAREER MODES hides GO RACING and GARAGE, but it places its own foot (css/career.css).
const LONE = `.sheet:where(:not(#cr-inner)):has(> .sheet-foot > ${LONE_EXIT}):not(:has(> :nth-child(4 of :not(nav))))`;
// The lone-exit rule nests its parts ("& > .sheet-body"), which cssRules does not flatten: spell them out under their parent.
const parent = flat.find((r) => r.selector === LONE);
const nest = css.slice(css.indexOf(`${LONE} {`) + LONE.length + 2);
const rules = flat.concat(cssRules(nest.slice(0, nest.search(/\n {2}\}/)))
  .map((r) => ({ ...r, selector: r.selector.replace(/^&/, () => LONE), context: parent ? parent.context : [] })));
const BODY = `${LONE} > .sheet-body`;
const RESERVE = "max(var(--r-lg), calc(var(--pad) * 0.5))";

test("lone-exit body is the last row and reserves the corner radius below its last row", () => {
  assert.equal(decl(rules, BODY, "grid-row"), "2");
  assert.equal(decl(rules, BODY, "padding-bottom"), RESERVE);
  assert.equal(decl(rules, BODY, "scroll-padding-bottom"), RESERVE);
});

/* Selectors-4 specificity [id, class, type]: :is/:not/:has take their most specific argument, :where is zero,
   :nth-child(An+B of S) is one pseudo-class plus S's. Enough for the two selectors below; not a general parser. */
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
      if (m[1] === "where") continue;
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

/* Does child `i` of a footer match a compound selector? `kids` are [{ tag, hidden }]. Covers the pseudo-classes the lone-exit
   rule uses (and :only-child, which it replaced), so the selector is read from the sheet and run, not compared as text. */
function matches(sel, kids, i) {
  const el = kids[i];
  for (let at = 0; at < sel.length;) {
    let m = /^[a-z]+/.exec(sel.slice(at));
    if (m) { if (el.tag !== m[0]) return false; at += m[0].length; continue; }
    if (sel.startsWith("[hidden]", at)) { if (!el.hidden) return false; at += 8; continue; }
    m = /^:([\w-]+)/.exec(sel.slice(at));
    assert.ok(m, `unsupported selector at "${sel.slice(at)}"`);
    at += m[0].length;
    let arg = null;
    if (sel[at] === "(") {
      const from = at + 1;
      let depth = 0;
      do { depth += sel[at] === "(" ? 1 : sel[at] === ")" ? -1 : 0; at++; } while (depth);
      arg = sel.slice(from, at - 1);
    }
    const any = (list) => list.split(/,\s*/).some((s) => matches(s, kids, i));
    const first = (order) => {
      const [n, of] = arg.split(" of ");
      assert.equal(n, "1", "only the first match is modelled");
      return order.find((k) => matches(of, kids, k)) === i;
    };
    const order = kids.map((_, k) => k);
    const ok = { is: () => any(arg), where: () => any(arg), not: () => !any(arg), "only-child": () => kids.length === 1,
      "nth-child": () => first(order), "nth-last-child": () => first(order.reverse()) }[m[1]];
    assert.ok(ok, `unsupported pseudo-class :${m[1]}`);
    if (!ok()) return false;
  }
  return true;
}

test("a lone BACK/CLOSE rides in the head beside a [hidden] sibling, and leaves it when the sibling shows (#16216)", () => {
  const body = rules.find((r) => r.selector.endsWith("> .sheet-body") && r.decls.get("grid-row") === "2" && r.selector.includes(":has(> .sheet-foot > "));
  const exit = body.selector.slice(body.selector.indexOf(":has(> .sheet-foot > ") + ":has(> .sheet-foot > ".length, body.selector.indexOf("):not(:has("));
  const lone = (...kids) => kids.some((_, i) => matches(exit, kids, i));
  const button = { tag: "button", hidden: false }, shut = { tag: "button", hidden: true };
  const notice = { tag: "p", hidden: false }, quiet = { tag: "p", hidden: true };
  assert.ok(lone(button), "a truly lone button, as before");
  assert.ok(lone(quiet, button), "LEARN: the notice is silent");
  assert.ok(lone(shut, shut, button), "RACE A FRIEND: BACK and the invite button are hidden");
  assert.ok(!lone(notice, button), "LEARN: the notice speaks, so the footer is a row again");
  assert.ok(!lone(shut, button, button), "RACE A FRIEND: a second button shows");
  assert.ok(!lone(shut), "a hidden button is no exit");
  assert.ok(!lone(quiet, notice), "a lone message is no exit");
  // The bottom-row width rule uses the same test, so the two cannot disagree.
  assert.equal(decl(rules, `.sheet-foot:where(:not(#cr-inner > *)) .bigbtn${exit.slice(":is(button, a)".length)}`, "flex"), "0 1 auto");
});
