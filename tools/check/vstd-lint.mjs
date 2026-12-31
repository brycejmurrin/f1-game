#!/usr/bin/env node
//
// @doc REPORT, not a gate: lists every `.speed`-vs-literal comparison, always exits 0. The gate is tests/unit/vstd-invariant.
// @skill tune-physics
// vstd-lint — the asserted form of the PACE invariant in AGENTS.md:
//
//   "Adding anything that divides a speed by VMAX, or compares one against a
//    literal, means picking vTop() or vStd()."
//
// PACE is a GROUND-SPEED SCALE. The OVERALL SPEED slider multiplies the car's
// real m/s, so a threshold written against a raw speed means a DIFFERENT
// fraction of the car's envelope at every setting. `vStd(v)` re-expresses a
// speed on the standard pace-5 scale, which is the scale every hard-coded
// number in this file was written against.
//
// The prose invariant has been violated FOUR times:
//   A5  — the beached-rescue gate was `GRASS_V * 0.6 + 1.5`, true only at PACE 1.
//   A13 — `c.otArmed` required a bare `c.speed > 15` while the active-aero
//         floor thirty lines below correctly read `vStd(c.speed) > X_MIN_SPEED`.
//         Overtake armed at 42 % of top speed at pace 0.5 and 16 % at pace 1.3,
//         against active aero's constant 35 %.
//   A16 — the third and fourth, both cosmetic, both in one FX block. The rain
//         spray's `c.speed > 15` + `(c.speed - 15) / 45` ramp this lint flagged
//         outright (max strength 0.47 at pace 0.5 — full spray unreachable).
//         The launch-wheelspin smoke's `_pax > 4.5` it did NOT: an ACCELERATION
//         carries no `.speed`. It surfaced anyway, because the lint flagged the
//         `c.speed > 0.5 && c.speed < 12` window on the very same line and
//         writing that row's justification meant reading the line — peak
//         getaway accel is 3.50 m/s² at pace 0.5, so the effect never fired at
//         all. PACE multiplies `ACCEL` exactly as it multiplies ground speed,
//         which is why js/game.js grew `aStd()` beside `vStd()`. Worth knowing
//         about this tool: it catches one shape of the class and drags a reader
//         within a line of the others.
//
// THE RULE, in one sentence: a `.speed` read (or a local or parameter that holds one, #14929) compared with < <= > >= against a
// numeric literal, an all-caps constant (dotted or not) or a file-local `const name = <number>`
// (#3009) is a violation unless the speed is wrapped in `vStd(...)`.
//
// Not every hit is a bug — a force, a divide-by-zero floor, a sign test and the
// reverse crawl are all legitimately absolute. Those live in ALLOWED in
// tests/unit/vstd-invariant.test.mjs, each with a written justification. The point of
// the allow-list is that a NEW absolute speed threshold cannot be added without
// somebody writing down why it is allowed to be absolute.
//
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";
import { maskNonCode } from "../lib/js-strip.mjs";

const require = createRequire(import.meta.url);
const MANIFEST = require("../manifest.cjs");

const ROOT = path.resolve(fileURLToPath(import.meta.url), "../../..");

// js/game.js (where PACE lives) plus every MANIFEST module whose CODE reads a
// `.speed` — the very thing this lint inspects — wherever in the tree it sits.
// Derived from the rosters, not from a directory: a file that moves is still
// linted, and a file that stops reading car speed drops out on its own. The
// circuit defs and their scenery closures are data and are skipped by roster
// membership. Comments and strings are blanked before the probe, so a file
// that only MENTIONS speed is not linted for it.
// (docs/research/TREE-RESTRUCTURE-2026-09.md §Phase 2 — tools rewritten before the move.)
const SPEED_READ = /\.speed\b/;

/** Every module path the manifest loads: FULL, every DEFERRED list, and EVERY `LAZY_*` export that is a list of
 *  file paths (the `*_EDGES` pair lists are not), deduplicated in manifest order. Derived, not hand-copied: the
 *  hand-copied roster this replaced had silently dropped six lazy lists (66 modules, all of js/race/*).
 *  TODO: switch to the shared all-lazy-rosters helper in tools/manifest.cjs once it lands. */
export function rosterFiles(manifest = MANIFEST) {
  const lists = [manifest.FULL, ...Object.values(manifest.DEFERRED || {})];
  for (const [k, v] of Object.entries(manifest)) {
    if (/^LAZY_/.test(k) && Array.isArray(v) && v.length && v.every((f) => typeof f === "string")) lists.push(v);
  }
  return [...new Set(lists.flat())];
}

export function defaultFiles(root = ROOT) {
  const data = new Set([...MANIFEST.CIRCUITS.map(MANIFEST.circuitPath), ...MANIFEST.LAZY_SCENERY]);
  const rostered = rosterFiles();
  const files = [];
  for (const rel of rostered) {
    if (data.has(rel)) continue;
    if (rel === MANIFEST.PATHS.GAME
        || SPEED_READ.test(maskNonCode(fs.readFileSync(path.join(root, rel), "utf8")))) files.push(rel);
  }
  return files;
}

// ── source hygiene ────────────────────────────────────────────────────────────
// stripNonCode is maskNonCode (tools/lib/js-strip.mjs): comments and string bodies blanked in place, offsets kept.
export { maskNonCode as stripNonCode };

// ── the matcher ───────────────────────────────────────────────────────────────
// `.vx` / `.vz` are a body's world velocity: the same raw m/s under another name (#14929).
const SPEED = /\.(?:speed|vx|vz)\b/g;
// After the speed read: an optional `|| 0` default, then any closing parens that
// were actually opened earlier in this statement — so `Math.abs(c.speed) > 8`,
// `(c.speed || 0) > 8` and `(a.speed - b.speed) > 0.5` all reach the operator.
const DEFAULTED = /^\s*\|\|\s*0/;
// A threshold is a numeric literal OR an UPPER_SNAKE constant (`OT_MIN_SPEED`,
// `X_MIN_SPEED`, `GRASS_V`): a named constant is the same absolute m/s number
// with a label on it, and `c.speed > OT_MIN_SPEED` read raw (the A13 shape) went
// unseen while only digits were matched. A constant that is a SCALE-aware
// quantity (`REVERSE_MAX`, a flat -5 m/s) is approved in ALLOWED like a literal.
// #14929: a dotted path to one (`PC.OT_MIN_SPEED`) and a one-word all-caps name (`VMAX`) are the same number too.
const THRESHOLD = String.raw`((?<![\w$.])-?\d+(?:\.\d+)?(?![\w.])|(?<![\w$.])(?:[A-Za-z_$][\w$]*\.)*(?:[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|[A-Z][A-Z0-9]+)(?![\w$.(]))`;
const CMP_TAIL = String.raw`\s*(>=|<=|>|<)\s*(?:Math\.(?:abs|max|min)\(\s*)?[A-Za-z_$][\w$.]*$`;
// Literal-first order: `15 < c.speed`.
const matchers = (threshold) => ({
  fwd: new RegExp(String.raw`^(>=|<=|>|<)\s*` + threshold),
  back: new RegExp(threshold + CMP_TAIL),
  backLocal: new RegExp(threshold + String.raw`\s*(>=|<=|>|<)\s*(?:Math\.(?:abs|max|min)\(\s*)?$`),
});
const BASE = matchers(THRESHOLD);

// #3009 — the same number behind a LOCAL name: `const lim = 30; … c.speed > lim`.
// Dataflow-lite and deliberately narrow: a name counts as a threshold only when
// the file declares it exactly once, with `const`, initialised from a bare
// numeric literal. A `let`, a computed initialiser (`const lim = vTop() * 0.3`)
// or a second declaration of the name anywhere in the file (a shadowing local,
// a parameter's twin) leaves it unflagged, so a scale-aware local never reads
// as a raw m/s number. UPPER_SNAKE names already match THRESHOLD.
const NUM_CONST = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*-?\d+(?:\.\d+)?\s*(?=[;,\n])/g;
const UPPER_SNAKE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
export function numericConsts(src) {
  const names = new Set();
  let m;
  NUM_CONST.lastIndex = 0;
  while ((m = NUM_CONST.exec(src))) {
    const n = m[1];
    if (UPPER_SNAKE.test(n)) continue;
    const esc = n.replace(/\$/g, "\\$");
    const decls = src.match(new RegExp(String.raw`(?<![\w$.])(?:const|let|var|function)\s+` + esc + String.raw`(?![\w$])`, "g")) || [];
    const params = new RegExp(String.raw`\([^()]*(?<![\w$.])` + esc + String.raw`(?![\w$])[^()]*\)\s*(?:=>|\{)`).test(src);
    if (decls.length === 1 && !params) names.add(n);
  }
  return [...names].sort();
}
function fileMatchers(src) {
  const names = numericConsts(src);
  if (!names.length) return BASE;
  const alt = names.map((n) => n.replace(/\$/g, "\\$")).join("|");
  return matchers(THRESHOLD.slice(0, -1) + String.raw`|(?<![\w$.])(?:` + alt + String.raw`)(?![\w$.(]))`);
}

// #14929 — the speed held in a LOCAL: `const v = c.speed; … v > 60`, `const { speed } = c`, `const { speed: v } = c`.
// Narrow like numericConsts: the initialiser must be nothing but the raw read (an optional Math.abs / Math.max(0, …)
// and `|| 0` around it), so `vStd(c.speed)` or any arithmetic on it is not an alias. The alias holds from its
// declaration to the end of the block it is declared in, and an inner re-declaration of the name ends it.
const RAW_READ = String.raw`(?:[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*\??\.(?:speed|vx|vz)|speed(?![\w$.(]))(?:\s*\|\|\s*0)?`;
const RAW_INIT = String.raw`(?:Math\.abs\(\s*${RAW_READ}\s*\)|Math\.max\(\s*0\s*,\s*${RAW_READ}\s*\)|\(\s*${RAW_READ}\s*\)|\+?${RAW_READ})(?:\s*\|\|\s*0)?`;
const ALIAS_DECL = new RegExp(String.raw`(?<![\w$.])([A-Za-z_$][\w$]*)\s*=\s*${RAW_INIT}\s*(?=[;,\n)])`, "g");
// A PARAMETER called `speed` carries the caller's raw read into a helper (js/physics/brake-cue.js urgencyOf).
const SPEED_PARAM = /\(([^()]*(?<![\w$.])speed(?![\w$])[^()]*)\)\s*(?:=>\s*)?\{/g;
const NOT_A_FUNCTION = /(?<![\w$.])(?:if|while|for|switch|catch|with)\s*$/;
const DESTRUCTURE = /(?:const|let|var)\s*\{([^{}]*)\}\s*=/g;
function blockEnd(src, from) {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth < 0) return i;
  }
  return src.length;
}
// The statement the name sits in must be a declaration: `v = c.speed` on a property or a plain assignment is not one.
function isDeclaration(src, at) {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const ch = src[i];
    if (ch === ")" || ch === "]" || ch === "}") depth++;
    else if (ch === "(" || ch === "[" || ch === "{") { if (depth === 0) return /(?:const|let|var)\s/.test(src.slice(i + 1, at)); depth--; }
    else if (ch === ";" && depth === 0) return /^\s*(?:const|let|var)\s/.test(src.slice(i + 1, at));
  }
  return /^\s*(?:const|let|var)\s/.test(src.slice(0, at));
}
/** Every local that holds a raw speed: `{name, start, end}`, the offsets its uses are read in. */
export function speedAliases(src) {
  const out = [];
  const add = (name, at) => {
    const end = blockEnd(src, at);
    const again = new RegExp(String.raw`(?:const|let|var)\s+` + name.replace(/\$/g, "\\$") + String.raw`(?![\w$])`, "g");
    again.lastIndex = at;
    const m = again.exec(src);
    out.push({ name, start: at, end: m && m.index < end ? m.index : end });
  };
  let m;
  SPEED_PARAM.lastIndex = 0;
  while ((m = SPEED_PARAM.exec(src))) if (!NOT_A_FUNCTION.test(src.slice(Math.max(0, m.index - 12), m.index))) add("speed", m.index + m[0].length);
  const inParam = out.slice();
  ALIAS_DECL.lastIndex = 0;
  while ((m = ALIAS_DECL.exec(src))) {
    const bare = !/\.(?:speed|vx|vz)/.test(m[0]);
    if (bare && !inParam.some((p) => m.index > p.start && m.index < p.end)) continue;
    if (isDeclaration(src, m.index)) add(m[1], m.index + m[0].length);
  }
  DESTRUCTURE.lastIndex = 0;
  while ((m = DESTRUCTURE.exec(src))) {
    const p = /(?:^|,)\s*speed\s*(?::\s*([A-Za-z_$][\w$]*))?\s*(?:=[^,]*)?(?=,|$)/.exec(m[1].trim());
    if (p) add(p[1] || "speed", m.index + m[0].length);
  }
  return out;
}
// Already normalised: `vStd(c.speed)` / `vStd(Math.abs(c.speed))`.
const VSTD_OPEN = /vStd\(\s*(?:Math\.(?:abs|max|min)\(\s*)?$/;
const VSTD_WRAP = /vStd\(\s*(?:Math\.(?:abs|max|min)\(\s*)?[A-Za-z_$][\w$.]*$/;
// The property chain the `.speed` hangs off, walking back from it.
const CHAIN = /[A-Za-z_$][\w$.]*$/;
const CALLEE = /[\w$.]+$/;

// Unmatched `(` in the prefix since the last STATEMENT boundary — how many
// closing parens may be skipped before the comparison operator without leaving
// the expression the speed read sits in.
function openParens(before) {
  let cut = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    if (before[i] === ";" || before[i] === "{" || before[i] === "}") { cut = i + 1; break; }
  }
  let depth = 0;
  for (let i = cut; i < before.length; i++) {
    if (before[i] === "(") depth++;
    else if (before[i] === ")") depth = Math.max(0, depth - 1);
  }
  return Math.min(depth, 4);
}

/**
 * Flag every `.speed` compared against a numeric literal without vStd().
 *
 * @param {Map<string,string>} files  relative path -> source text
 * @returns {{file:string,line:number,expr:string,code:string}[]} sorted, stable
 */
export function speedLiteralViolations(files) {
  const hits = [];
  for (const [file, raw] of files) {
    const src = maskNonCode(raw);
    const { fwd: CMP_NUM, back: NUM_CMP, backLocal: NUM_CMP_LOCAL } = fileMatchers(src);
    const lines = raw.split("\n");
    const starts = [0];
    for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
    const lineAt = (idx) => {           // binary search: offset -> 1-based line
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; }
      return lo + 1;
    };
    // Every raw-speed read: the property itself, then each use of a local that holds one.
    const reads = [];
    let m;
    SPEED.lastIndex = 0;
    while ((m = SPEED.exec(src))) reads.push({ start: m.index, end: m.index + m[0].length, tail: m[0] });
    for (const al of speedAliases(src)) {
      const use = new RegExp(String.raw`(?<![\w$.])` + al.name.replace(/\$/g, "\\$") + String.raw`(?![\w$(.:]|\s*=[^=])`, "g");
      use.lastIndex = al.start;
      while ((m = use.exec(src)) && m.index < al.end) {
        if (/[*\/]\s*$/.test(src.slice(Math.max(0, m.index - 4), m.index))) continue;   // `v * v <= …`: a product, not a speed
        reads.push({ start: m.index, end: m.index + m[0].length, tail: m[0], local: true });
      }
    }
    for (const { start, end, tail, local } of reads) {
      const before = src.slice(Math.max(0, start - 400), start);
      if ((local ? VSTD_OPEN : VSTD_WRAP).test(before)) continue;          // already pace-normalised

      let k = end;
      const dflt = DEFAULTED.exec(src.slice(end, end + 12));
      if (dflt) k += dflt[0].length;
      let budget = openParens(before), closed = 0;
      for (;;) {                          // skip whitespace and owned `)` alike
        let j = k;
        while (src[j] === " " || src[j] === "\t" || src[j] === "\n" || src[j] === "\r") j++;
        if (budget > 0 && src[j] === ")") { k = j + 1; budget--; closed++; continue; }
        k = j; break;
      }
      const fwd = CMP_NUM.exec(src.slice(k, k + 48));
      const back = (local ? NUM_CMP_LOCAL : NUM_CMP).exec(before);

      const chain = local ? "" : (CHAIN.exec(before) || [""])[0];
      // Render the whole operand, balancing back over any parens we skipped, so
      // the reported expression is the code a reader can grep for.
      let exprStart = start - chain.length;
      for (let want = closed; want > 0 && exprStart > 0; ) {
        const ch = src[--exprStart];
        if (ch === ")") want++;
        else if (ch === "(") want--;
      }
      if (closed && src[exprStart] === "(") {          // absorb the callee name
        exprStart -= (CALLEE.exec(src.slice(Math.max(0, exprStart - 40), exprStart)) || [""])[0].length;
      }
      const operand = src.slice(exprStart, k).replace(/\s+/g, " ").trim();
      let expr = null;
      if (fwd) expr = `${operand} ${fwd[1]} ${fwd[2]}`;
      else if (back) expr = `${back[1]} ${back[2]} ${chain}${tail}`;
      if (!expr) continue;

      const line = lineAt(start);
      hits.push({ file, line, expr: expr.replace(/\s+/g, " ").trim(), code: (lines[line - 1] || "").trim() });
    }
  }
  hits.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.expr.localeCompare(b.expr));
  return hits;
}

/** Stable identity of a hit — file + expression + the line it sits on. */
export function violationKey(v) {
  return `${v.file} :: ${v.expr} :: ${v.code}`;
}

export function readFiles(list = defaultFiles(), root = ROOT) {
  return new Map(list.map((f) => [f, fs.readFileSync(path.join(root, f), "utf8")]));
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  exitIfHelp(args, `usage: node tools/check/vstd-lint.mjs [file-or-dir ...]
  Lists every .speed-vs-literal comparison in js/ (default scope) or the given files/dirs (non-recursive).
  A REPORT, not a gate: always exits 0; the gate is tests/unit/vstd-invariant.test.mjs.`);
  // A directory argument expands to its .js files (non-recursive), so
  // `vstd-lint.mjs js/game.js js/game/` works the way the auditor prompt
  // spells it instead of dying on EISDIR.
  const expand = (a) => {
    const abs = path.resolve(a);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
      return fs.readdirSync(abs).filter((f) => f.endsWith(".js")).sort().map((f) => path.join(abs, f));
    }
    return [abs];
  };
  const list = args.length
    ? args.flatMap(expand).map((a) => path.relative(ROOT, a))
    : defaultFiles();
  // ALWAYS EXITS 0, deliberately. The approved-absolute set (ALLOWED +
  // SUSPECT) lives in tests/unit/vstd-invariant.test.mjs, which imports this
  // module — so this CLI cannot know it without a cycle, and every hit it
  // prints on a clean tree (26 on 2026-10-05) is already justified there. That test
  // is the gate; this is the listing. An exit code here would be a guard that
  // fails on a healthy tree, which is worse than no guard at all.
  const hits = speedLiteralViolations(readFiles(list));
  if (!hits.length) {
    console.log("✓ no raw speed-vs-literal comparisons");
  } else {
    for (const v of hits) console.log(`${v.file}:${v.line}  ${v.expr}\n    ${v.code}`);
    console.log(`\n${hits.length} speed-vs-literal comparison(s). Each must be vStd()-normalised or justified in tests/unit/vstd-invariant.test.mjs.`);
  }
}
