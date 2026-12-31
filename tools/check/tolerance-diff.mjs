#!/usr/bin/env node
// @doc Fails a PR that loosens a test tolerance (toBeCloseTo digits, a bound, tol/eps) or drops an assertion.
// @section runner
//
// tolerance-diff — AGENTS.md rule 9 ("never widen a tolerance … to get green") was prose only. A test that
// goes red after a production change is most cheaply "fixed" by loosening its assertion; this reads the diff
// and refuses that shape.
//
//   node tools/check/tolerance-diff.mjs --base <ref>          # diff merge-base(<ref>, HEAD)..HEAD; exit 1 on a finding
//   node tools/check/tolerance-diff.mjs --diff-file f.diff    # a `git diff -U0` already on disk (the unit test's door)
//   node tools/check/tolerance-diff.mjs --base <ref> --advisory   # print, exit 0
//
// WHAT COUNTS. In a changed test file (tests/**/*.{js,mjs,cjs}) a removed line and an added line that are
// IDENTICAL once their numbers, string literals and trailing `//` comment are masked (so a reworded assertion
// message still pairs) and their comparators folded (`<=` pairs `<`, toBeLessThanOrEqual pairs toBeLessThan), with a
// number or a comparator moved the loosening way. Lines pair by that masked form inside a hunk, not by index, so a
// comment inserted above an edited assertion does not shift the pairing.
//   toBeCloseTo(x, D)                         D lowered   (fewer digits of agreement); x may hold calls of its own
//   x <= N, x < N, N > x, N >= x, toBeLessThan[OrEqual](N)        N raised
//   x >= N, x > N, N < x, N <= x, toBeGreaterThan[OrEqual](N)     N lowered
//   < X * N / toBeLessThan(X * N) / tol * N   N raised;  > X * N / toBeGreaterThan(X * N)  N lowered
//   x <= ref + N, x > ref - N, x + N >= ref, toBeLessThan(ref + N)     the signed offset moved the way that gives the
//     comparison room: on the larger side raised, on the smaller side lowered (#15406). Not an offset: an index or
//     count (either side ends in `.length` / `.size`), a `for (…;` condition, a coefficient (`ref + N * w`), and an
//     offset inside a nested call or bracket (`Math.max(a, b + N)`)
//   tol/tolerance/eps/epsilon/delta/slack/within = N   |N| raised
//   near(a, b, N), close/closeTo/approx…/almost…(a, b, N)      a tolerance N raised, or a digit count N lowered. The
//     helper's own definition in the file says which (`< p` against `10 ** -p`); with none there, `closeTo` with two
//     integers counts digits and the rest are tolerances. Neither the call nor a bound in the helper's own head
//     needs an assert word on its line (#15406)
//   (a, b, e = N) => Math.abs(a - b) <= e     a helper's default tolerance |N| raised, or default digits lowered
//   const ANY_NAME = N, when the file compares against ANY_NAME (`< NAME`, `NAME >`, toBeLessThan(NAME) …)
//                                             moved the way that comparison loosens
//   `<` -> `<=`, `>` -> `>=`, toBeLessThan -> toBeLessThanOrEqual …   a strict comparison made inclusive
//   expect(…)/assert…(…) lines removed as a NET drop: one with a masked twin added anywhere in the file moved,
//   each other added assertion in the file partners one (a rewrite), and the excess is "assertion removed". A VACUOUS
//   added assertion (assert.ok(true), expect(true).toBe(true), anything `|| true`) partners nothing.
//   `timeout: N`, `.setTimeout(N)` on any test line                      N raised
//   a constant product `0.01 * 50` is folded to 0.5 first, so `< 0.01` -> `< 0.01 * 50` is a raised bound
//   a line INSIDE a multi-line assert(…)/expect(…) call (its args, not a nested function body) is an asserting line,
//   from the hunk itself or, for a -U0 hunk holding only the bound line, from the file at HEAD
//   NET-added skips: test/it/describe .skip/.todo/.fixme, test.fail, xit(, t.skip(/t.todo(, a { skip:/todo: } option
//   NET-added `|| true` inside an assertion: "assertion short-circuited"
//   a deleted test file whose assertions are not matched by assertions added in other test files (and that names no
//   deleted subject): "test file deleted"; excused by a row {file, deletedFile: true, reason}
// DELETED SUBJECT (retro #13401 A4). A removed assertion whose subject was deleted in the same diff is a deletion,
// not a widening: listed as `deletedWithSubject`, never a finding. A subject is dead when it is a deleted file, or a
// top-level or exported name a removed non-test line declared (function/class/const/let/var; the body of a file-level
// IIFE is top level) that no added line re-declares and the file no longer holds at HEAD. A local is no subject: its
// name in a test is a coincidence (#16084). A test helper or import removed with a reference to a dead subject is dead too (fixpoint).
// The assertion counts only when its own removed block (the top-level statement or test( block it sat in) names a
// dead subject: an assertion dropped while its subject lives stays "assertion removed" (rule 9).
// In tests/data/*.json (not golden/recorded data, DATA_SKIP) a `"key": N` line whose key has a budget word
// (max, min, budget, tol, eps, limit, ceiling, floor) moved the loosening way: min/floor lowered, the rest raised.
// Numbers: 1, 1.5, .5, 1e-6, 1E-6, 1_000. Only lines that assert (expect/assert/toBe…) or name a tolerance are
// looked at for the inline rules, so a loop bound is not a finding.
// WHEN IT FAILS. On any unexcused finding, whether or not the diff touches production code (#13426, D-067). It once
// failed only beside a js/ css/ index.html sw.js edit, so a test-only car passed its own CI and then turned the merge
// train red once folded beside a production car (7 of 59 trains). Rule 9 is about the tests, not the pairing, and the
// fold applies this same check to every finding type, so no type is test-only safe. `production` is still reported.
// EXCEPTIONS. tests/data/tolerance-exceptions.json rows {file, line, to, reason}: `line` is the WHOLE added line
// (trimmed; a trailing `//` note and `,`/`;` ignored) and `to` the excused new value, so a later edit of the same line
// is a new finding (#10271). An "assertion removed" row has `removed: true` and the removed line instead of `to`; a
// "test skipped"/"assertion short-circuited" row has `marker: true` and the whole added line. A row
// with no reason, no `to`, or a ROTTEN one (its file is gone, or no longer holds `line` with `to` in it; or a
// `removed` row the diff does not use while its file holds `line` more than `kept` times, #15589) FAILS the run whatever else changed: delete it.
// `kept: N` (default 0) on a `removed` row is the number of identical lines the PR leaves in the file: with fewer than N
// at HEAD the row excuses nothing (#16084).
// A row that is merely idle in this diff (it excused an earlier PR) is listed.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseFlags } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const EXCEPTIONS = path.join(ROOT, "tests/data/tolerance-exceptions.json");
// A numeric literal: not the tail of an identifier (`vec3`) or a property (`a.0`); leading dot, either-case exponent
// and `_` separators allowed.
const NUM = String.raw`-?(?<![\w$.])(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?`;
const TOLNAME = String.raw`\b(?:tol(?:erance)?|eps(?:ilon)?|delta|slack|within)\w*`;
const NOT_OFFSET = String.raw`(?<![\w$)\]]\s*[+-]\s*|[\w$)\]](?=-))`;
const toNum = (s) => Number(String(s).replace(/_/g, ""));

const isTestFile = (f) => /^tests\/.+\.(?:js|mjs|cjs)$/.test(f);
// Golden and recorded data move with the code by design (a regen, a timing census, a settings export); budgets do not.
// ratchets.json is its own gate (tools/check/ratchets.mjs names every raise).
const DATA_SKIP = /golden|refs?\b|export|registry|timings|baseline|ratchets|tolerance-exceptions/;
const isDataFile = (f) => /^tests\/data\/[^/]+\.json$/.test(f) && !DATA_SKIP.test(path.basename(f));
const isProduction = (f) => /^(?:js\/|css\/|index\.html$|sw\.js$)/.test(f);

/** Each rule: a global regex whose capture group 1 is the number, and which direction is looser; or `find(line,
 *  source)` -> [{ v: the literal as written, s: the value compared, looser }] where a regex cannot follow brackets. */
const up = (o, n) => n > o, down = (o, n) => n < o;
const RULES = [
  { name: "upper bound", re: new RegExp(String.raw`(?:toBeLessThan(?:OrEqual)?\(\s*|(?<![<=>-])<=?\s*)(${NUM})`, "g"), looser: up },
  { name: "lower bound", re: new RegExp(String.raw`(?:toBeGreaterThan(?:OrEqual)?\(\s*|(?<![<=>-])>=?\s*)(${NUM})`, "g"), looser: down },
  // literal first: `0.01 > err` is `err < 0.01`; the 1 of `i + 1 < n` is an offset, not the literal (offsetBounds)
  { name: "upper bound (literal first)", re: new RegExp(String.raw`${NOT_OFFSET}(${NUM})\s*>(?![>=]?>)`, "g"), looser: up },
  { name: "lower bound (literal first)", re: new RegExp(String.raw`${NOT_OFFSET}(${NUM})\s*<(?!<)`, "g"), looser: down },
  // a scaled bound: `< TOL * 2`, `toBeLessThan(ref * 1.1)`, `tol * 3`; `> ref * 0.9`
  { name: "scaled upper bound", re: new RegExp(String.raw`(?:toBeLessThan(?:OrEqual)?\(\s*|(?<![<=>-])<=?\s*)[\w$.]+\s*\*\s*(${NUM})`, "g"), looser: up },
  { name: "scaled lower bound", re: new RegExp(String.raw`(?:toBeGreaterThan(?:OrEqual)?\(\s*|(?<![<=>-])>=?\s*)[\w$.]+\s*\*\s*(${NUM})`, "g"), looser: down },
  { name: "scaled tolerance", re: new RegExp(String.raw`(?:${TOLNAME}\s*\*\s*(${NUM}))`, "gi"), looser: up },
  { name: "named tolerance", re: new RegExp(String.raw`${TOLNAME}\s*[:=,(]\s*(${NUM})`, "gi"),
    looser: (o, n) => Math.abs(n) > Math.abs(o) },
];

const OPEN = "([{", CLOSE = ")]}";
/** The span of the operand that starts at `i` and runs `step` (1 right, -1 left): it ends at an unmatched bracket or a
 *  top-level `,` `;` `?` `:` `=` `!` `&` `|` `<` `>`. Bracket contents are blanked with `_`, so offsets stay in place. */
function operand(c, i, step) {
  const [into, outOf] = step > 0 ? [OPEN, CLOSE] : [CLOSE, OPEN];
  let depth = 0, text = "", at = i;
  for (; at >= 0 && at < c.length; at += step) {
    const ch = c[at];
    if (outOf.includes(ch)) { if (depth-- === 0) break; }
    const keep = depth === 0;
    if (keep && /[,;?:=!&|<>]/.test(ch) && !(ch === "?" && c[at + 1] === ".")) break; // `a?.b` is one operand
    if (into.includes(ch)) depth++;
    text = step > 0 ? text + (keep ? ch : "_") : (keep ? ch : "_") + text;
  }
  return text;
}
/** Top-level `+ N` / `- N` terms of an operand: `v` the literal as NUM reads it, `s` its signed value. */
function offsets(text) {
  const out = [];
  for (const m of text.matchAll(new RegExp(NUM, "g"))) {
    if (/^\s*[*/%]/.test(text.slice(m.index + m[0].length))) continue;
    const v = toNum(m[0]), op = /[\w$)\]}"]\s*([+-])\s*$/.exec(text.slice(0, m.index));
    if (op) out.push({ v, s: op[1] === "-" ? -v : v });
    else if (m[0].startsWith("-") && /[\w$)\]}"]\s*$/.test(text.slice(0, m.index))) out.push({ v, s: v }); // `ref-0.5`
  }
  return out;
}
const COUNT = /\.(?:length|size)\b/;
/** Every offset of every comparison on the line, with the direction that loosens it. */
function offsetBounds(line) {
  const c = code(line), out = [];
  for (const m of c.matchAll(CMP)) {
    if (/\bfor\s*\([^;]*;[^;]*$/.test(c.slice(0, m.index))) continue; // a loop condition
    const less = /^(?:<|toBeLess)/.test(m[0]), call = m[0].endsWith("(");
    const right = operand(c, m.index + m[0].length, 1), left = call ? "" : operand(c, m.index - 1, -1);
    if (COUNT.test(right) || COUNT.test(left)) continue;
    for (const o of offsets(right)) out.push({ ...o, looser: less ? up : down });
    for (const o of offsets(left)) out.push({ ...o, looser: less ? down : up });
  }
  return out;
}
/** The arguments of a call whose `(` is at `open`, or null when it does not close on this line. */
function callArgs(c, open) {
  const args = [""];
  let depth = 0;
  for (const ch of c.slice(open)) {
    if (OPEN.includes(ch) && depth++ === 0) continue;
    if (CLOSE.includes(ch) && --depth === 0) return args.map((a) => a.trim());
    if (ch === "," && depth === 1) args.push(""); else args[args.length - 1] += ch;
  }
  return null;
}
const LITERAL = new RegExp(`^${NUM}$`);
function closeToDigits(line) {
  const c = code(line);
  return [...c.matchAll(/toBeCloseTo\(/g)].map((m) => callArgs(c, m.index + m[0].length - 1)?.[1])
    .filter((a) => a && LITERAL.test(a)).map((a) => ({ v: toNum(a), s: toNum(a), looser: down }));
}
RULES.unshift({ name: "toBeCloseTo digits", find: closeToDigits });
RULES.push({ name: "offset bound", find: offsetBounds });

/** A helper named for approximate equality: `near`, `near3`, `close`, `closeTo`, `approx…`, `almost…`, `nearly…`. */
const APPROX = String.raw`(?:near(?:ly\w*|\d*)|close(?:To)?|isClose(?:To)?|approx\w*|almost\w*)`;
const APPROX_CALL = new RegExp(String.raw`(?:(?<![\w$.])|\bassert\.)(${APPROX})\(`, "g");
const APPROX_DEF = new RegExp(String.raw`\b(?:(?:const|let|var)\s+${APPROX}\s*=\s*(?:function\b|\(|\w+\s*=>)|function\s+${APPROX}\s*\()`);
const FN_HEAD = /\bfunction\s*[\w$]*\s*\(|(?:\b(?:const|let|var)\s+[\w$]+\s*=\s*(?:async\s*)?)\(/;
const looserTol = (o, n) => Math.abs(n) > Math.abs(o);
/** How helper text uses its parameter `p`: `down` (digits), `looserTol` (a tolerance), or null. `any`: a ceiling on
 *  anything counts; otherwise only one on a distance (Math.abs / Math.hypot), so `i < n` is not a tolerance. */
function paramUse(text, p, any) {
  const c = code(text), n = p.replace(/\$/g, "\\$");
  if (new RegExp(String.raw`10\s*\*\*\s*\(?\s*-\s*${n}\b|pow\(\s*10\s*,\s*-\s*${n}\b|toBeCloseTo\(.*,\s*${n}\s*\)`).test(c)) return down;
  const uses = new RegExp(String.raw`(?<![\w$.])${n}(?![\w$])`); // `<= p`, and `<= p * scale`
  for (const m of c.matchAll(CMP)) {
    const less = /^(?:<|toBeLess)/.test(m[0]), at = m.index + m[0].length;
    const right = operand(c, at, 1).trim(), left = operand(c, m.index - 1, -1).trim();
    const [small, big] = less ? [left, right] : [right, left];
    if (uses.test(big) && (any || /Math\.(?:abs|hypot)\b/.test(small + c.slice(0, m.index)))) return looserTol;
  }
  return null;
}
/** A helper's text from its head line to the end of its body (the first later line back at the head's indent). */
function helperText(lines, i) {
  const indent = /^\s*/.exec(lines[i])[0].length, out = [lines[i]];
  if (/;\s*$/.test(code(lines[i])) || /\}\s*$/.test(code(lines[i]))) return out[0];
  for (let j = i + 1; j < lines.length && j < i + 40; j++) {
    if (lines[j].trim() && /^\s*/.exec(lines[j])[0].length <= indent) break;
    out.push(lines[j]);
  }
  return out.map(code).join(" ");
}
const paramName = (a) => /^([A-Za-z_$][\w$]*)/.exec(a)?.[1];
/** Which way argument `k` of helper `name` loosens, read from its definition in `source`; undefined with none there. */
function helperArg(source, name, k) {
  const lines = String(source || "").split("\n");
  const def = new RegExp(String.raw`\b(?:const|let|var)\s+${name}\s*=\s*(?:async\s*)?(?:function\s*[\w$]*\s*)?\(|\bfunction\s+${name}\s*\(`);
  const i = lines.findIndex((l) => def.test(code(l)));
  if (i < 0) return undefined;
  const c = code(lines[i]), m = def.exec(c), args = callArgs(c, m.index + m[0].length - 1);
  if (!args) return undefined; // a parameter list over several lines
  const p = paramName(args[k] || "");
  if (!p) return null;
  return paramUse(helperText(lines, i), p, true) || (TOLNAME_RE.test(p) ? looserTol : null); // or passed on by name
}
/** Literal third arguments of approximate-equality calls. */
function positional(line, source) {
  const c = code(line), out = [];
  for (const m of c.matchAll(APPROX_CALL)) {
    if (/\bfunction\s+$/.test(c.slice(0, m.index))) continue;
    const a = callArgs(c, m.index + m[0].length - 1)?.[2];
    if (!a || !LITERAL.test(a)) continue;
    const v = toNum(a), use = helperArg(source, m[1], 2);
    if (use === null) continue;
    const digits = (o, n) => (Number.isInteger(o) && Number.isInteger(n) ? n < o : looserTol(o, n));
    out.push({ v, s: v, looser: use || (/closeTo$/i.test(m[1]) ? digits : looserTol) });
  }
  return out;
}
/** Literal defaults of a helper's parameters that its body uses as a tolerance or a digit count. */
function defaults(line, source) {
  const c = code(line), m = FN_HEAD.exec(c), args = m && callArgs(c, m.index + m[0].length - 1);
  if (!args) return [];
  const lines = String(source || "").split("\n");
  const i = lines.findIndex((l) => mask(fold(l)) === mask(c)); // masked: the old line finds its body too
  const body = i < 0 ? c : helperText(lines, i), out = [];
  for (const a of args) {
    const d = /^([A-Za-z_$][\w$]*)\s*=\s*(.+)$/.exec(a);
    if (!d || !LITERAL.test(d[2])) continue;
    const use = paramUse(body, d[1], APPROX_DEF.test(c));
    if (use) out.push({ v: toNum(d[2]), s: toNum(d[2]), looser: use });
  }
  return out;
}
/** Rules that need no assert word on the line: an approximate-equality helper is the assertion. */
const HELPER_RULES = [{ name: "positional tolerance", find: positional }, { name: "default tolerance", find: defaults }];
const TOLNAME_RE = new RegExp(`^${TOLNAME.slice(2)}$`, "i");
const ASSERTISH = /\b(?:expect|assert|toBe\w*|within|tol\w*|eps\w*|delta|slack)\b/i;
/** Blank string literals and a trailing line comment: an edited message or note is not a different assertion. */
const STRINGS = /(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g;
const code = (line) => String(line).replace(STRINGS, '""').replace(/\/\/.*$/, "");
const mask = (line) => code(line).replace(new RegExp(NUM, "g"), "#").replace(/\s+/g, " ").trim();
/** A comparison operator; `=>` and `<<`/`>>` are not one. */
const CMP = /toBe(?:Less|Greater)Than(?:OrEqual)?\(|(?<![<=>!-])[<>]=?(?![<>=])/g;
/** mask() with comparators folded to their strict form, so `x < #` pairs `x <= #`. */
const cmpMask = (line) => mask(line).replace(CMP, (t) => t.replace("OrEqual", "").replace("=", ""));
const comparators = (line) => code(line).match(CMP) || [];
const isStrict = (t) => !/=|OrEqual/.test(t);
/** An asserting call whose removal drops a check (a comment or JSDoc line is not one). */
const ASSERT_CALL = /\b(?:expect|assert)(?:\s*\.\s*\w+)?\s*\(/;
const isAssertion = (line) => !/^\s*(?:\*|\/\*)/.test(line) && ASSERT_CALL.test(code(line));
/** `|| true` (or `|| !0`): a condition that can no longer fail. */
const SHORT = /\|\|\s*(?:true|!0)\b/;
const stripShort = (line) => String(line).replace(/\s*\|\|\s*(?:true|!0)\b/g, "");
/** An assertion that cannot fail: it never stands in for a removed one. */
const VACUOUS = /\bassert(?:\.ok)?\(\s*(?:true|1|!0)\s*[,)]|\bexpect\(\s*(?:true|1)\s*\)\s*\.\s*(?:toBe\(\s*(?:true|1)\s*\)|toBeTruthy\(\s*\))/;
const isVacuous = (line) => VACUOUS.test(code(line)) || SHORT.test(code(line));
/** A skip, todo, fixme or expected-fail marker on a test line: added net, a test stopped guarding. */
const SKIP_MARK = new RegExp([
  String.raw`\b(?:test|it|describe|suite|context)\s*\.\s*(?:describe\s*\.\s*)?(?:skip|todo|fixme)\s*\(`,
  String.raw`\btest\s*\.\s*fail\s*\(`, String.raw`(?<![\w$.])x(?:it|test|describe)\s*\(`,
  String.raw`(?<![\w$])t\s*\.\s*(?:skip|todo)\s*\(`,
  String.raw`\b(?:test|it|describe)\s*\([^)]*\{[^}]*\b(?:skip|todo)\s*:\s*(?!false\b|undefined\b|null\b)`,
].join("|"));
const isSkip = (line) => SKIP_MARK.test(code(line));
/** `a * b` / `a / b` of numeric literals folded to one literal (not after another * / %, which binds first). */
const PRODUCT = new RegExp(String.raw`(?<![*/%]\s*)(${NUM})((?:\s*[*/]\s*${NUM})+)(?!\s*\*)`, "g");
const fold = (line) => code(line).replace(PRODUCT, (all, a, rest) => {
  let v = toNum(a);
  for (const m of rest.matchAll(new RegExp(String.raw`([*/])\s*(${NUM})`, "g"))) v = m[1] === "*" ? v * toNum(m[2]) : v / toNum(m[2]);
  return Number.isFinite(v) ? String(+v.toPrecision(12)) : all;
});
/** Indices of `lines` inside an assert(…)/expect(…) call's own argument list (not a nested { function body }). */
export function assertSpan(lines) {
  const out = new Set();
  let depth = 0, braces = 0;
  lines.forEach((raw, i) => {
    const c = code(raw);
    let from = 0;
    if (depth <= 0) {
      const m = /^\s*(?:\*|\/\*)/.test(raw) ? null : ASSERT_CALL.exec(c);
      if (!m) return;
      depth = 0; braces = 0; from = m.index;
    } else if (braces === 0) out.add(i);
    for (const ch of c.slice(from)) {
      if (ch === "(") depth++; else if (ch === ")") depth--; else if (ch === "{") braces++; else if (ch === "}") braces--;
      if (depth <= 0) { depth = 0; braces = 0; }
    }
  });
  return out;
}
/** Exception-row line form: trimmed, a trailing `//` note (no quotes in it) and a trailing `,`/`;` dropped. */
export const normLine = (line) => String(line).trim().replace(/\s*\/\/[^"'`]*$/, "").replace(/[,;]\s*$/, "").trim();
const numbers = (re, line) => [...code(line).matchAll(re)].map((m) => toNum(m[1]));

/** `const NAME = N` (also let/var, a NAME: N object field): the declared name and number. */
const DECL = new RegExp(String.raw`(?:\b(?:const|let|var)\s+|^\s*)([A-Za-z_$][\w$]*)\s*[:=]\s*(${NUM})\s*[;,]?\s*$`);
/** How a file's assertions compare against NAME: "up" (NAME is a ceiling), "down" (a floor), or null when it is never a bound. */
export function boundUse(source, name) {
  if (!source) return null;
  const n = name.replace(/\$/g, "\\$");
  const ceil = new RegExp(String.raw`(?:(?<![<=>-])<=?\s*|toBeLessThan(?:OrEqual)?\(\s*)${n}\b|\b${n}\s*>(?![>=]?>)`);
  const floor = new RegExp(String.raw`(?:(?<![<=>-])>=?\s*|toBeGreaterThan(?:OrEqual)?\(\s*)${n}\b|\b${n}\s*<(?!<)`);
  // only asserting lines count: `i < N_LAPS` in a loop is not a bound
  const src = String(source).split("\n").filter((l) => ASSERTISH.test(l)).map(code).join("\n");
  const c = ceil.test(src), f = floor.test(src);
  return c && !f ? "up" : f && !c ? "down" : null;
}

/** A raised timeout on any test line: the test now waits longer for what it checks. */
const TIMEOUT = { name: "timeout raised", re: new RegExp(String.raw`(?:\btimeout\s*:\s*|\.setTimeout\(\s*)(${NUM})`, "gi"), looser: up };

/** Compare one removed line to one added line; every loosened number is one finding. `inAssert`: the added line sits
 *  inside a multi-line assertion call, so it asserts with no assert/expect word of its own. */
export function loosenings(oldLine, newLine, { source = "", inAssert = false } = {}) {
  oldLine = fold(oldLine); newLine = fold(newLine);
  if (cmpMask(oldLine) !== cmpMask(newLine)) return [];
  const out = [];
  const ta = numbers(TIMEOUT.re, oldLine), tb = numbers(TIMEOUT.re, newLine);
  if (ta.length === tb.length) ta.forEach((o, i) => { if (up(o, tb[i])) out.push({ rule: TIMEOUT.name, from: o, to: tb[i] }); });
  const d = DECL.exec(code(newLine)), od = DECL.exec(code(oldLine));
  if (d && od && !TOLNAME_RE.test(d[1])) {
    const use = boundUse(source, d[1]), o = toNum(od[2]), v = toNum(d[2]);
    if (use && o !== v && (use === "up" ? up : down)(o, v)) out.push({ rule: `bound constant ${d[1]}`, from: o, to: v });
  }
  const run = (rules) => {
    for (const rule of rules) {
      const read = (l) => (rule.find ? rule.find(l, source) : numbers(rule.re, l).map((v) => ({ v, s: v, looser: rule.looser })));
      const a = read(oldLine), b = read(newLine);
      if (a.length !== b.length) continue;
      a.forEach((o, i) => { if (o.s !== b[i].s && b[i].looser(o.s, b[i].s)) out.push({ rule: rule.name, from: o.v, to: b[i].v }); });
    }
  };
  // one number moved is one finding: `< TOL * 2` is both a scaled bound and a scaled tolerance
  const once = () => out.filter((f, i) => out.findIndex((g) => g.from === f.from && g.to === f.to) === i);
  run(HELPER_RULES);
  if (!inAssert && !ASSERTISH.test(newLine) && !APPROX_DEF.test(newLine)) return once();
  const co = comparators(oldLine), cn = comparators(newLine);
  if (co.length === cn.length) co.forEach((t, i) => { if (isStrict(t) && !isStrict(cn[i])) out.push({ rule: "comparator made inclusive", from: t, to: cn[i] }); });
  run(RULES);
  return once();
}

/** A `"key": N` line of a tests/data JSON file. */
const DATA_LINE = new RegExp(String.raw`^\s*"([^"]+)"\s*:\s*(${NUM})\s*,?\s*$`);
const BUDGET_WORD = /^(?:max|min|budget|tol|tolerance|eps|epsilon|limit|ceiling|floor)$/;
/** The budget direction a JSON key implies: "down" (min/floor), "abs" (tol/eps), "up" (the rest), or null. */
export function dataKeyBound(key) {
  if (/[/.]/.test(key)) return null; // a path or file name, not a field
  const words = key.split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).map((w) => w.toLowerCase());
  const hit = words.filter((w) => BUDGET_WORD.test(w));
  if (!hit.length) return null;
  if (hit.some((w) => w === "min" || w === "floor")) return hit.every((w) => w === "min" || w === "floor") ? "down" : null;
  return hit.some((w) => /^(?:tol|tolerance|eps|epsilon)$/.test(w)) ? "abs" : "up";
}
/** A data line pair with the same budget key: the loosening, or null. */
export function dataLoosening(oldLine, newLine) {
  const o = DATA_LINE.exec(oldLine), n = DATA_LINE.exec(newLine);
  if (!o || !n || o[1] !== n[1]) return null;
  const dir = dataKeyBound(n[1]), a = toNum(o[2]), b = toNum(n[2]);
  const loose = dir === "up" ? b > a : dir === "down" ? b < a : dir === "abs" ? Math.abs(b) > Math.abs(a) : false;
  return loose ? { rule: `data budget ${n[1]}`, from: a, to: b } : null;
}

/** Parse `git diff -U0` text: per file, the hunks' removed / added lines. */
export function parseDiff(text) {
  const files = [];
  let cur = null, hunk = null;
  for (const raw of String(text).split("\n")) {
    const f = /^diff --git a\/(.+?) b\/(.+)$/.exec(raw);
    if (f) { cur = { file: f[2], hunks: [], deleted: false }; files.push(cur); hunk = null; continue; }
    if (!cur) continue;
    if (!hunk && raw.startsWith("deleted file mode")) { cur.deleted = true; continue; }
    if (raw.startsWith("@@")) { hunk = { removed: [], added: [], newStart: Number(/\+(\d+)/.exec(raw)?.[1] || 0) }; cur.hunks.push(hunk); continue; }
    if (!hunk || raw.startsWith("---") || raw.startsWith("+++")) continue;
    if (raw.startsWith("-")) hunk.removed.push(raw.slice(1));
    else if (raw.startsWith("+")) hunk.added.push(raw.slice(1));
  }
  return files;
}

/** Names a line declares: function/class/const/let/var (destructuring included) and import/require bindings. */
const DECL_NAMES = /\b(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)|\bclass\s+([A-Za-z_$][\w$]*)|\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g;
export function declaredNames(line) {
  const c = code(line), out = new Set();
  for (const m of c.matchAll(DECL_NAMES)) out.add(m[1] || m[2] || m[3]);
  const destr = /\b(?:const|let|var)\s*\{([^}]*)\}\s*=/.exec(c) || /^\s*import\s*\{([^}]*)\}/.exec(c);
  if (destr) for (const part of destr[1].split(",")) {
    const n = /([A-Za-z_$][\w$]*)\s*$/.exec(part.replace(/\s*=.*$/, "").trim());
    if (n) out.add(n[1]);
  }
  const imp = /^\s*import\s+(?:\*\s*as\s+)?([A-Za-z_$][\w$]*)/.exec(c);
  if (imp && imp[1] !== "type") out.add(imp[1]);
  return [...out].filter((n) => n.length >= 3);
}
/** Split a hunk's removed lines into blocks: a new block starts at a top-level statement or a test(/it(/describe( call. */
const BLOCK_START = /^(?:[A-Za-z_$]|\s*(?:test|it|describe)(?:\.\w+)?\s*\()/;
function blocks(lines) {
  const out = [];
  lines.forEach((l, i) => { if (!out.length || BLOCK_START.test(l)) out.push([]); out[out.length - 1].push(i); });
  return out;
}
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Path suffixes of a deleted file with at least two components (`a/b/c.js` gives `a/b/c.js`, `b/c.js`). */
const pathKeys = (file) => { const p = file.split("/"); return p.slice(0, -1).map((_, i) => p.slice(i).join("/")); };

const indentOf = (l) => /^\s*/.exec(l)[0].length;
/** The line that opens a file-level IIFE: `const X = (function () {`, `(() => {`, `X = Object.freeze((function () {`. */
const IIFE_OPEN = /^(?:\S.*(?:=|\|\|)\s*)?(?:Object\.freeze\()?\((?:async\s*)?(?:function\b[^(]*\([^)]*\)|\([^)]*\)\s*=>)\s*\{\s*$/;
/** The line that encloses removed line `i` of hunk `h` (code() form): the nearest earlier one with a smaller indent, in
 *  the hunk and then in the file at HEAD above it; "" with none. */
function enclosing(h, i, headLines) {
  const indent = indentOf(h.removed[i]);
  // `+N,0` (nothing added) names the line BEFORE the deletion; otherwise N is the first added line
  const above = headLines.slice(0, h.added.length ? Math.max(0, h.newStart - 1) : h.newStart);
  for (const lines of [h.removed.slice(0, i), above]) {
    const up = lines.findLast((l) => l.trim() && !/^\s*(?:\/\/|\/?\*)/.test(l) && indentOf(l) < indent);
    if (up !== undefined) return code(up);
  }
  return "";
}
/** Column 0, or directly in a file-level IIFE's body. */
const atFileLevel = (h, i, headLines) => indentOf(h.removed[i]) === 0 || IIFE_OPEN.test(enclosing(h, i, headLines));
/** The object a module hands out: `return {`, `return Object.freeze({`, `module.exports = {`, `window.X = {`. */
const API_OPEN = String.raw`(?:\breturn|\bmodule\.exports\s*=|\bwindow\.\w+\s*=)\s*(?:Object\.freeze\(\s*)?\{`;
/** Is `name` a function or class nested in a factory (`create(G)`) that a removed line of the file handed out: in an
 *  API object, on its line or on one of its own, or as `G.name = name`? A nested value (`const gap = 1`) never is. */
function exportedNested(f, name, line, headLines) {
  const n = escRe(name), c = code(line);
  if (!new RegExp(String.raw`\b(?:function\s*\*?|class)\s*${n}(?![\w$])|(?<![\w$])${n}\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[\w$]+\s*=>)`).test(c)) return false;
  const inApi = new RegExp(String.raw`${API_OPEN}.*(?<![\w$.])${n}(?![\w$(])`), item = new RegExp(String.raw`(?:^|[,:])\s*${n}\s*(?:,|$)`);
  const assigned = new RegExp(String.raw`\.[\w$]+\s*=\s*${n}\s*[;,]?\s*$`), open = new RegExp(`${API_OPEN}[^}]*$`);
  return f.hunks.some((h) => h.removed.some((r, i) => {
    const t = code(r);
    return inApi.test(t) || assigned.test(t) || (item.test(t) && open.test(enclosing(h, i, headLines)));
  }));
}

/** The subjects this diff deletes: { names: Set, paths: string[] }, and `mentions(text)` -> does text name one. */
export function deadSubjects(files, src) {
  const added = new Set();
  for (const f of files) for (const h of f.hunks) for (const a of h.added) for (const n of declaredNames(a)) added.add(n);
  const gone = (f, n) => {
    if (added.has(n)) return false;
    if (f.deleted) return true;
    const s = src(f.file);
    return s == null || !new RegExp(`(?<![\\w$])${escRe(n)}(?![\\w$])`).test(s);
  };
  const names = new Set(), paths = [];
  for (const f of files) if (f.deleted) paths.push(...pathKeys(f.file));
  const nameRe = () => names.size ? new RegExp(`(?<![\\w$])(?:${[...names].map(escRe).join("|")})(?![\\w$])`) : null;
  const mentions = (text) => {
    const t = String(text), re = nameRe();
    return (re && re.test(code(t))) || paths.some((p) => t.includes(p));
  };
  // Seed: file-level or exported declarations removed from non-test files.
  for (const f of files) if (!isTestFile(f.file)) {
    let head = null;
    for (const h of f.hunks) h.removed.forEach((r, i) => {
      const lost = declaredNames(r).filter((n) => gone(f, n));
      if (!lost.length) return;
      head ??= String((!f.deleted && src(f.file)) || "").split("\n");
      const top = atFileLevel(h, i, head);
      for (const n of lost) if (top || exportedNested(f, n, r, head)) names.add(n);
    });
  }
  // Propagate: a test-file block removed with a dead reference kills the names it declared (helpers, imports).
  for (let grew = true; grew;) {
    grew = false;
    for (const f of files) if (isTestFile(f.file)) for (const h of f.hunks) for (const b of blocks(h.removed)) {
      const lines = b.map((i) => h.removed[i]);
      if (!mentions(lines.join("\n"))) continue;
      for (const l of lines) for (const n of declaredNames(l)) {
        if (!names.has(n) && gone(f, n)) { names.add(n); grew = true; }
      }
    }
  }
  return { names, paths, mentions };
}

export function loadExceptions(file = EXCEPTIONS) {
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, "utf8")).exceptions || [];
}

/** The test file's text at HEAD (the checkout): bound-constant uses and rotten exception rows read it. */
export function diskSource(file) {
  try { return fs.readFileSync(path.join(ROOT, file), "utf8"); } catch { return null; }
}

/** `kept` on a `removed` row: how many identical lines its PR left in the file. A whole number, 0 when absent. */
const keptOk = (e) => e.kept === undefined || (Number.isInteger(e.kept) && e.kept >= 0);

/** Copies of row `e`'s line in `text`. */
const copiesOf = (e, text) => String(text ?? "").split("\n").filter((l) => normLine(l) === normLine(e.line)).length;

/** Does exception row `e` excuse finding `r`? The whole line and the excused value, never a substring (#10271). `text`
 *  is the file at HEAD: a `removed` row excuses only while the `kept` copies it promises are still there (#16084). */
export function rowMatches(e, r, text) {
  if (r.deletedFile || e?.deletedFile) return !!(e?.reason && r.deletedFile && e.deletedFile === true && e.file === r.file);
  if (!e || e.file !== r.file || !e.reason || typeof e.line !== "string") return false;
  if (normLine(e.line) !== normLine(r.line)) return false;
  if (r.marker || e.marker) return r.marker === true && e.marker === true;
  return r.removed ? e.removed === true && keptOk(e) && copiesOf(e, text) >= (e.kept ?? 0) : e.removed !== true && e.to === r.to;
}

/** A row FAILS the run when it has no reason, names no excused value, or the tree no longer holds what it excused:
 *  the whole line with `to` among its numbers. A `removed` row is the reverse: it rots when the file holds more than
 *  `kept` (default 0) copies of its line, or `kept` is not a whole number. check() asks only about rows the diff does not use, so a PR that deletes one of two identical lines passes. */
export function rowRotten(e, text) {
  if (e?.deletedFile === true) return !e.reason || text != null; // the file came back: the row excuses nothing now
  if (!e?.reason || typeof e.line !== "string" || !e.line.trim() || text == null) return true;
  const copies = () => copiesOf(e, text);
  // idle, with more live copies than the PR kept: the row would excuse deleting one of them (#15589)
  if (e.removed === true) return !keptOk(e) || copies() > (e.kept ?? 0);
  if (e.marker === true) return copies() === 0;
  if (e.to === undefined || e.to === null) return true;
  const want = normLine(e.line);
  const line = String(text).split("\n").find((l) => normLine(l) === want);
  if (line == null) return true;
  if (typeof e.to !== "number") return !comparators(line).includes(String(e.to));
  return ![...code(line).matchAll(new RegExp(NUM, "g"))].map((m) => toNum(m[0])).includes(e.to);
}

/** -> { findings, excepted, deletedWithSubject, staleExceptions, idleExceptions, production, fail }
 *  `readSource(file)` -> text or null; the unit test passes fixtures, the CLI reads the checkout. */
export function check(diffText, { exceptions = [], readSource = diskSource } = {}) {
  const files = parseDiff(diffText);
  const production = files.filter((f) => isProduction(f.file)).map((f) => f.file);
  const raw = [];
  const cache = new Map();
  const src = (file) => { if (!cache.has(file)) cache.set(file, readSource(file)); return cache.get(file); };
  const dead = deadSubjects(files, src);
  const deletedWithSubject = [], gone = [];
  let surplus = 0; // assertions the kept test files gained net: a deleted file's checks may have moved there
  for (const f of files) {
    if (isDataFile(f.file)) {
      for (const h of f.hunks) {
        const used = new Set();
        for (const add of h.added) {
          const key = DATA_LINE.exec(add)?.[1];
          const j = key == null ? -1 : h.removed.findIndex((r, i) => !used.has(i) && DATA_LINE.exec(r)?.[1] === key);
          if (j < 0) continue;
          used.add(j);
          const l = dataLoosening(h.removed[j], add);
          if (l) raw.push({ file: f.file, line: add.trim(), ...l });
        }
      }
      continue;
    }
    if (!isTestFile(f.file)) continue;
    const orphans = [], spare = [], skips = [0, []], shorts = [0, []];
    const head = f.deleted ? null : src(f.file);
    const headSpan = head ? assertSpan(head.split("\n")) : new Set();
    for (const h of f.hunks) {
      const span = assertSpan(h.added), inSpan = (a) => span.has(a) || (h.newStart > 0 && headSpan.has(h.newStart - 1 + a));
      // skips and `|| true` count net per file: a moved skip is not a new one
      for (const r of h.removed) { if (isSkip(r)) skips[0]++; if (SHORT.test(code(r))) shorts[0]++; }
      h.added.forEach((a, i) => { if (isSkip(a)) skips[1].push(a); if (SHORT.test(code(a)) && (isAssertion(a) || inSpan(i))) shorts[1].push(a); });
      // Pair by masked form, not index: an inserted comment or line above the edit must not shift the pairing.
      // Exact masks pair first, then comparator-folded ones (`<` edited to `<=`).
      const used = new Set(), paired = new Set();
      for (const form of [mask, cmpMask, (l) => cmpMask(fold(stripShort(l)))]) {
        h.added.forEach((add, a) => {
          if (paired.has(a)) return;
          const k = form(add);
          const j = h.removed.findIndex((r, i) => !used.has(i) && form(r) === k);
          if (j < 0) return;
          used.add(j); paired.add(a);
          for (const l of loosenings(h.removed[j], add, { source: src(f.file), inAssert: inSpan(a) })) raw.push({ file: f.file, line: add.trim(), ...l });
        });
      }
      const blockOf = new Map();
      for (const b of blocks(h.removed)) { const text = b.map((i) => h.removed[i]).join("\n"); for (const i of b) blockOf.set(i, text); }
      h.removed.forEach((r, i) => {
        if (used.has(i) || !isAssertion(r) || f.deleted) return;
        // its subject went with it: a deletion, not a widening (retro #13401 A4)
        if (dead.mentions(blockOf.get(i))) deletedWithSubject.push({ file: f.file, line: r.trim() });
        else orphans.push(r);
      });
      spare.push(...h.added.filter((a, i) => !paired.has(i)));
    }
    for (const [rule, [was, now]] of [["test skipped", skips], ["assertion short-circuited", shorts]]) {
      for (const a of now.slice(was)) raw.push({ file: f.file, line: a.trim(), rule, from: null, to: null, marker: true });
    }
    if (f.deleted) {
      const lines = f.hunks.flatMap((h) => h.removed), n = lines.filter(isAssertion).length;
      if (n && !dead.mentions(lines.join("\n"))) gone.push({ file: f.file, n });
      continue;
    }
    // An orphan whose masked twin was added elsewhere in the file moved. The rest count only as a NET drop: each
    // unpaired added assertion in the file partners one (a rewrite, a merge into one deepEqual), so a file that
    // ends with fewer assertions than it had reports that many removed lines, the last ones in diff order.
    const left = orphans.filter((r) => {
      const j = spare.findIndex((a) => a != null && mask(a) === mask(r));
      if (j >= 0) spare[j] = null;
      return j < 0;
    });
    const drop = left.length - spare.filter((a) => a != null && isAssertion(a) && !isVacuous(a)).length;
    surplus += Math.max(0, -drop);
    for (const r of drop > 0 ? left.slice(-drop) : []) {
      raw.push({ file: f.file, line: r.trim(), rule: "assertion removed", from: null, to: null, removed: true });
    }
  }
  for (const g of gone) {
    const moved = Math.min(surplus, g.n);
    surplus -= moved;
    if (moved < g.n) raw.push({ file: g.file, line: `(deleted) ${g.n - moved} of ${g.n} assertions not re-added`, rule: "test file deleted", from: null, to: null, removed: true, deletedFile: true });
  }
  const used = new Set();
  const findings = [], excepted = [];
  for (const r of raw) {
    const hit = exceptions.findIndex((e) => rowMatches(e, r, src(r.file)));
    if (hit >= 0) { used.add(hit); excepted.push({ ...r, reason: exceptions[hit].reason }); } else findings.push(r);
  }
  // STALE fails: no reason, or rotten (the file is gone or no longer holds the excused text). An idle row that is
  // still true of the tree excused an earlier PR and is only listed.
  const staleExceptions = [], idleExceptions = [];
  exceptions.forEach((e, i) => {
    if (used.has(i) && e.reason) return;
    if (rowRotten(e, e.file ? src(e.file) : null)) staleExceptions.push(e);
    else idleExceptions.push(e);
  });
  const fail = findings.length > 0 || staleExceptions.length > 0;
  return { findings, excepted, deletedWithSubject, staleExceptions, idleExceptions, production, fail };
}

// TRANSIENT FETCH (#8469). On CI's blobless partial clone `git diff` and `git merge-base` lazily fetch from the
// promisor remote, so a dropped connection turned into a red guard with no test failed. Only a network signature
// retries; any other failure still exits 2 at once.
export const TRANSIENT_FETCH = /promisor remote|Connection reset|early EOF|RPC failed|Could not resolve host/i;
/** Backoff before each retry: 2 retries after the first attempt, 3 attempts in all. */
export const RETRY_DELAYS_MS = Object.freeze([2000, 5000]);
const errText = (e) => `${e?.stderr ?? ""}\n${e?.message ?? ""}`;
export const isTransientFetch = (e) => TRANSIENT_FETCH.test(errText(e));
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Run `exec()`; on a transient-fetch throw, wait and retry per `delays`. A non-transient throw, or the last
 *  transient one, propagates. `sleep` and `log` are injectable for the unit test. */
export function withFetchRetry(exec, { delays = RETRY_DELAYS_MS, sleep = sleepSync, log = (m) => console.error(m) } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { return exec(); } catch (e) {
      if (attempt >= delays.length || !isTransientFetch(e)) throw e;
      log(`tolerance-diff: transient fetch failure, retry ${attempt + 1}/${delays.length} in ${delays[attempt] / 1000} s `
        + `(${String(e?.stderr || e?.message || "").trim().split("\n")[0]})`);
      sleep(delays[attempt]);
    }
  }
}

export function gitDiff(base, { exec = (a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 << 20 }), ...retry } = {}) {
  const git = (...a) => withFetchRetry(() => exec(a), retry);
  let from = base;
  try { from = git("merge-base", base, "HEAD").trim(); } catch (e) {
    // an unrelated ref: diff it directly; a merge-base still failing on the network is no answer, so give up
    if (isTransientFetch(e)) throw e;
  }
  // tools/ is read only for deleted subjects (a dead tool's tests go with it); it is not production
  return git("diff", "-U0", "--no-color", from, "HEAD", "--", "tests", "js", "css", "index.html", "sw.js", "tools");
}

function main() {
  const argv = process.argv.slice(2);
  const cli = parseFlags(argv, ["--base", "--diff-file", "--advisory", "--help"]);
  if (cli.has("--help") || (!cli.has("--base") && !cli.has("--diff-file"))) {
    console.log("usage: node tools/check/tolerance-diff.mjs --base <ref> [--advisory]\n"
      + "       node tools/check/tolerance-diff.mjs --diff-file <git diff -U0 file>\n"
      + "  Fails when a diff loosens a test tolerance or drops an assertion (rows excepted in tests/data/tolerance-exceptions.json).");
    return;
  }
  let text;
  try { text = cli.has("--diff-file") ? fs.readFileSync(cli.flag("--diff-file"), "utf8") : gitDiff(cli.flag("--base")); }
  catch (e) { console.error(`tolerance-diff: cannot read the diff (${String(e.message).split("\n")[0]}); a shallow clone needs the base fetched`); process.exit(2); }
  const r = check(text, { exceptions: loadExceptions() });
  for (const f of r.findings) console.log(f.removed ? `REMOVED ${f.file}: ${f.rule}   ${f.line}` : f.marker ? `LOOSENED ${f.file}: ${f.rule}   ${f.line}`
    : `LOOSENED ${f.file}: ${f.rule} ${f.from} -> ${f.to}   ${f.line}`);
  for (const d of r.deletedWithSubject) console.log(`deleted with its subject ${d.file}: ${d.line}`);
  for (const e of r.excepted) console.log(`excepted ${e.file}: ${e.rule} ${e.from} -> ${e.to} (${e.reason})`);
  for (const e of r.staleExceptions) console.log(`STALE exception ${e.file} ${JSON.stringify(e.line)}: no reason or \`to\`, its file no longer holds that whole line with that value, or an unused removed row's line is in the file more than \`kept\` times (fix or delete the row)`);
  console.log(`tolerance-diff: ${r.findings.length} loosened, ${r.excepted.length} excepted, ${r.staleExceptions.length} stale, `
    + `${r.idleExceptions.length} idle exception row(s), ${r.production.length} production file(s) changed`);
  if (r.fail && !cli.has("--advisory")) {
    if (r.staleExceptions.length) console.log("Delete the stale rows from tests/data/tolerance-exceptions.json.");
    console.log("Fix the code, not the assertion. If the looser bound is the right new truth, add a row {file, line (the whole line), to, reason}"
      + " (an assertion removed on purpose: {file, line, removed: true, reason}, plus kept: N when N identical lines stay; a skip or `|| true`: {file, line, marker: true, reason};"
      + " a test file deleted: {file, deletedFile: true, reason}) to tests/data/tolerance-exceptions.json.");
    process.exit(1);
  }
}

if (isMain(import.meta.url)) main();
