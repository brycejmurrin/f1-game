/* Gardener carve #9289 m2/m3: nesting a repeated selector prefix must not change one computed style.
   The pin is the stylesheet FLATTENED the way a browser resolves CSS Nesting: every style rule becomes
   (at-rule chain, full selector, declarations) in cascade order, a nested `& x` / `x` inside a single
   complex parent P reading as `P x` (≡ `:is(P) x`: the same elements, the same specificity). Its sha256 is
   pinned per file BEFORE the move; the carve passes only if each flattened sheet hashes the same after it, so
   a dropped, re-ordered, re-scoped or re-spelt rule fails here with the first record that differs.
   Re-pin only on a deliberate style change: `node tests/unit/css-flat-equivalence-9289.test.mjs --print`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { ROOT } from "../helpers/root.mjs";

const ws = (s) => s.replace(/\s+/g, " ").trim();

/** Split at top-level occurrences of `ch` (outside (), [] and strings). */
function splitTop(s, ch) {
  const out = [];
  let depth = 0, q = "", from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === ch && depth === 0) { out.push(s.slice(from, i)); from = i + 1; }
  }
  out.push(s.slice(from));
  return out;
}

function stripComments(css) {
  let out = "", q = "";
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (q) { out += c; if (c === "\\") out += css[++i] ?? ""; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'") { q = c; out += c; continue; }
    if (c === "/" && css[i + 1] === "*") { const end = css.indexOf("*/", i + 2); i = end < 0 ? css.length : end + 1; out += " "; continue; }
    out += c;
  }
  return out;
}

/** Parse a block body into items: { decl } | { stmt } | { prelude, body }. */
function parseBlock(src) {
  const items = [];
  let depth = 0, q = "", from = 0, open = -1;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "{" && depth === 0) {
      if (open < 0) open = i;
      let d = 1, j = i + 1, qq = "";
      for (; j < src.length && d; j++) {
        const cj = src[j];
        if (qq) { if (cj === "\\") j++; else if (cj === qq) qq = ""; continue; }
        if (cj === '"' || cj === "'") qq = cj;
        else if (cj === "{") d++;
        else if (cj === "}") d--;
      }
      items.push({ prelude: ws(src.slice(from, open)), body: src.slice(open + 1, j - 1) });
      i = j - 1; from = j; open = -1;
    } else if (c === ";" && depth === 0) {
      const t = ws(src.slice(from, i));
      if (t) items.push(t.startsWith("@") ? { stmt: t } : { decl: t });
      from = i + 1;
    }
  }
  const tail = ws(src.slice(from));
  if (tail) items.push(tail.startsWith("@") ? { stmt: tail } : { decl: tail });
  return items;
}

function resolveSel(parent, prelude) {
  const kids = splitTop(prelude, ",").map(ws);
  if (parent == null) return kids.join(", ");
  const ps = splitTop(parent, ",").map(ws);
  const p = ps.length === 1 ? ps[0] : ":is(" + ps.join(", ") + ")";
  return kids.map((k) => (k.includes("&") ? k.replace(/&/g, p) : p + " " + k)).join(", ");
}

const GROUPING = /^@(media|supports|layer|container|scope|document|starting-style)\b/;

function flatten(items, ctx, sel, out) {
  let run = [];
  const flush = () => { if (run.length) { out.push([ctx.join(" | "), sel, run]); run = []; } };
  for (const it of items) {
    if (it.decl != null) { run.push(it.decl); continue; }
    flush();
    if (it.stmt != null) { out.push([ctx.join(" | "), sel, "@stmt " + it.stmt]); continue; }
    if (it.prelude.startsWith("@")) {
      if (GROUPING.test(it.prelude)) flatten(parseBlock(it.body), ctx.concat(it.prelude), sel, out);
      else out.push([ctx.join(" | "), sel, it.prelude + " { " + ws(it.body) + " }"]);   // @keyframes, @font-face: opaque
    } else {
      flatten(parseBlock(it.body), ctx, resolveSel(sel, it.prelude), out);
    }
  }
  flush();
}

export function flatRules(css) {
  const out = [];
  flatten(parseBlock(stripComments(css)), [], null, out);
  return out;
}

const hash = (rules) => crypto.createHash("sha256").update(JSON.stringify(rules)).digest("hex").slice(0, 16);

// Pinned on deploy tip 912d964f (before the carve). [records, sha256/16]
const PINS = {
"css/dialogs.css": [134, "439c52068e310657"],
  "css/overlays.css": [484, "6ded89d9535b8578"],
  "css/experience.css": [58, "42f32196334f3534"],
  "css/menus.css": [175, "f9e370a9e22b7176"],
  "css/carsetup.css": [364, "ffff03881f5b1aa0"],
  "css/tuner.css": [314, "b7724bcf36526dea"],
  "css/data.css": [469, "2d744dc03216aa21"],
  "css/editor.css": [302, "176d9fa6a87ca039"],
};

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

if (process.argv.includes("--print")) {
  for (const f of Object.keys(PINS)) { const r = flatRules(read(f)); console.log(`  "${f}": [${r.length}, "${hash(r)}"],`); }
} else {
  test("the flattener resolves nesting the way the cascade does", () => {
    const a = flatRules('@layer x { body:is([a], [b]) #p { c: 1; } body:is([a], [b]) #p > .s, body:is([a], [b]) #q { d: 2 } }');
    const b = flatRules('@layer x { body:is([a], [b]) { & #p { c: 1; } & #p > .s, #q { d: 2 } } }');
    assert.deepEqual(b, a);
    assert.deepEqual(flatRules(".a, .b { & .c { e: 1 } }"), [["", ":is(.a, .b) .c", ["e: 1"]]]);
    assert.notDeepEqual(flatRules(".a { x: 1 } .b { x: 2 }"), flatRules(".b { x: 2 } .a { x: 1 }"), "order is part of the pin");
  });

  for (const [f, [n, h]] of Object.entries(PINS)) {
    test(`${f} flattens to the pinned cascade (${n} records)`, () => {
      const r = flatRules(read(f));
      assert.equal(`${r.length} ${hash(r)}`, `${n} ${h}`,
        `${f} changed its flattened cascade; first records: ${JSON.stringify(r.slice(0, 2))}`);
    });
  }
}
