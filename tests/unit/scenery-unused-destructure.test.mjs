// Scenery api destructures carry no dead names (#12694 R4, hunt #12686).
// A circuit's scenery(api) callback that pulls a name out of `api` and never
// calls it is dead code that reads as a live dependency: Dijon's `drape` (only
// `drapeRun` was called) and Okayama's `groundPatch` (named only in comments)
// were the third case, after the #11876 Miami row. This walks every
// js/circuits/scenery/*.js, finds each `const|let { ... } = api` destructure,
// and fails on a bound local name with no use in the comment-stripped source
// outside the destructure itself.
//
// Run: node --test tests/unit/scenery-unused-destructure.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const DIR = path.join(ROOT, "js/circuits/scenery");

// Blank out comments (kept the same length, newlines kept) while leaving
// string and template literals intact, so a URL's `//` is not a comment.
export function stripComments(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === "/" && d === "/") {
      while (i < n && src[i] !== "\n") { out += " "; i++; }
    } else if (c === "/" && d === "*") {
      out += "  "; i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) { out += src[i] === "\n" ? "\n" : " "; i++; }
      if (i < n) { out += "  "; i += 2; }
    } else if (c === '"' || c === "'" || c === "`") {
      out += c; i++;
      while (i < n && src[i] !== c) {
        if (src[i] === "\\") { out += src[i] + (src[i + 1] ?? ""); i += 2; continue; }
        out += src[i]; i++;
      }
      if (i < n) { out += src[i]; i++; }
    } else { out += c; i++; }
  }
  return out;
}

// Each `{ ... } = api` destructure: the span and the local names it binds.
export function apiDestructures(code) {
  const re = /\b(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*api\b/g;
  const found = [];
  let m;
  while ((m = re.exec(code))) {
    const locals = m[1].split(",").map((s) => s.trim()).filter(Boolean).map((entry) => {
      const noDefault = entry.split("=")[0].trim();
      const parts = noDefault.split(":");
      return (parts[1] ?? parts[0]).trim().replace(/^\.\.\./, "");
    }).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
    found.push({ start: m.index, end: m.index + m[0].length, locals });
  }
  return found;
}

// Local names a file destructures from api and never uses.
export function unusedApiNames(src) {
  const code = stripComments(src);
  const spans = apiDestructures(code);
  let rest = code;
  for (const s of [...spans].reverse()) rest = rest.slice(0, s.start) + " ".repeat(s.end - s.start) + rest.slice(s.end);
  const unused = [];
  for (const s of spans) {
    for (const name of s.locals) {
      const esc = name.replace(/\$/g, "\\$");
      const use = new RegExp(`(?<![\\w$.])${esc}(?![\\w$])`);
      if (!use.test(rest)) unused.push(name);
    }
  }
  return unused;
}

test("the detector flags a name used only in a comment", () => {
  const src = "function f(api) {\n  const { a, b: bee, c } = api; // c is mentioned here\n  a(); bee(); /* c() */\n}\n";
  assert.deepEqual(unusedApiNames(src), ["c"]);
});

test("the detector ignores a member access of the same name", () => {
  const src = "function f(api) {\n  const { drape, drapeRun } = api;\n  drapeRun(); api.drape();\n}\n";
  assert.deepEqual(unusedApiNames(src), ["drape"]);
});

test("no circuit scenery file destructures an api name it never uses", () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".js")).sort();
  assert.ok(files.length > 10, "scenery files found");
  let destructures = 0;
  const bad = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(DIR, f), "utf8");
    destructures += apiDestructures(stripComments(src)).length;
    for (const name of unusedApiNames(src)) bad.push(`${f}: ${name}`);
  }
  assert.ok(destructures > 10, `api destructures found (${destructures})`);
  assert.deepEqual(bad, [], "drop each unused name from its `= api` destructure");
});
