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
//   toBeCloseTo(x, D)                         D lowered   (fewer digits of agreement)
//   x <= N, x < N, N > x, N >= x, toBeLessThan[OrEqual](N)        N raised
//   x >= N, x > N, N < x, N <= x, toBeGreaterThan[OrEqual](N)     N lowered
//   < X * N / toBeLessThan(X * N) / tol * N   N raised;  > X * N / toBeGreaterThan(X * N)  N lowered
//   tol/tolerance/eps/epsilon/delta/slack/within = N   |N| raised
//   const ANY_NAME = N, when the file compares against ANY_NAME (`< NAME`, `NAME >`, toBeLessThan(NAME) …)
//                                             moved the way that comparison loosens
//   `<` -> `<=`, `>` -> `>=`, toBeLessThan -> toBeLessThanOrEqual …   a strict comparison made inclusive
//   expect(…)/assert…(…) lines removed as a NET drop: one with a masked twin added anywhere in the file moved,
//   each other added assertion in the file partners one (a rewrite), and the excess is "assertion removed" (a deleted
//   test file is not scanned)
// DELETED SUBJECT (retro #13401 A4). A removed assertion whose subject was deleted in the same diff is a deletion,
// not a widening: listed as `deletedWithSubject`, never a finding. A subject is dead when it is a deleted file, or a
// name a removed non-test line declared (function/class/const/let/var) that no added line re-declares and the file
// no longer holds at HEAD; a test helper or import removed with a reference to a dead subject is dead too (fixpoint).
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
// is a new finding (#10271). An "assertion removed" row has `removed: true` and the removed line instead of `to`. A row
// with no reason, no `to`, or a ROTTEN one (its file is gone, or no longer holds `line` with `to` in it) FAILS the run
// whatever else changed: delete it. A row that is merely idle in this diff (it excused an earlier PR) is listed.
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
const toNum = (s) => Number(String(s).replace(/_/g, ""));

const isTestFile = (f) => /^tests\/.+\.(?:js|mjs|cjs)$/.test(f);
// Golden and recorded data move with the code by design (a regen, a timing census, a settings export); budgets do not.
// ratchets.json is its own gate (tools/check/ratchets.mjs names every raise).
const DATA_SKIP = /golden|refs?\b|export|registry|timings|baseline|ratchets|tolerance-exceptions/;
const isDataFile = (f) => /^tests\/data\/[^/]+\.json$/.test(f) && !DATA_SKIP.test(path.basename(f));
const isProduction = (f) => /^(?:js\/|css\/|index\.html$|sw\.js$)/.test(f);

/** Each rule: a global regex whose capture group 1 is the number, and which direction is looser. */
const up = (o, n) => n > o, down = (o, n) => n < o;
const RULES = [
  { name: "toBeCloseTo digits", re: new RegExp(String.raw`toBeCloseTo\([^()]*?,\s*(${NUM})\s*\)`, "g"), looser: down },
  { name: "upper bound", re: new RegExp(String.raw`(?:toBeLessThan(?:OrEqual)?\(\s*|(?<![<=>-])<=?\s*)(${NUM})`, "g"), looser: up },
  { name: "lower bound", re: new RegExp(String.raw`(?:toBeGreaterThan(?:OrEqual)?\(\s*|(?<![<=>-])>=?\s*)(${NUM})`, "g"), looser: down },
  // literal first: `0.01 > err` is `err < 0.01`
  { name: "upper bound (literal first)", re: new RegExp(String.raw`(${NUM})\s*>(?![>=]?>)`, "g"), looser: up },
  { name: "lower bound (literal first)", re: new RegExp(String.raw`(${NUM})\s*<(?!<)`, "g"), looser: down },
  // a scaled bound: `< TOL * 2`, `toBeLessThan(ref * 1.1)`, `tol * 3`; `> ref * 0.9`
  { name: "scaled upper bound", re: new RegExp(String.raw`(?:toBeLessThan(?:OrEqual)?\(\s*|(?<![<=>-])<=?\s*)[\w$.]+\s*\*\s*(${NUM})`, "g"), looser: up },
  { name: "scaled lower bound", re: new RegExp(String.raw`(?:toBeGreaterThan(?:OrEqual)?\(\s*|(?<![<=>-])>=?\s*)[\w$.]+\s*\*\s*(${NUM})`, "g"), looser: down },
  { name: "scaled tolerance", re: new RegExp(String.raw`(?:${TOLNAME}\s*\*\s*(${NUM}))`, "gi"), looser: up },
  { name: "named tolerance", re: new RegExp(String.raw`${TOLNAME}\s*[:=,(]\s*(${NUM})`, "gi"),
    looser: (o, n) => Math.abs(n) > Math.abs(o) },
];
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

/** Compare one removed line to one added line; every loosened number is one finding. */
export function loosenings(oldLine, newLine, { source = "" } = {}) {
  if (cmpMask(oldLine) !== cmpMask(newLine)) return [];
  const out = [];
  const d = DECL.exec(code(newLine)), od = DECL.exec(code(oldLine));
  if (d && od && !TOLNAME_RE.test(d[1])) {
    const use = boundUse(source, d[1]), o = toNum(od[2]), v = toNum(d[2]);
    if (use && o !== v && (use === "up" ? up : down)(o, v)) out.push({ rule: `bound constant ${d[1]}`, from: o, to: v });
  }
  if (!ASSERTISH.test(newLine)) return out;
  const co = comparators(oldLine), cn = comparators(newLine);
  if (co.length === cn.length) co.forEach((t, i) => { if (isStrict(t) && !isStrict(cn[i])) out.push({ rule: "comparator made inclusive", from: t, to: cn[i] }); });
  for (const rule of RULES) {
    const a = numbers(rule.re, oldLine), b = numbers(rule.re, newLine);
    if (!a.length || a.length !== b.length) continue;
    a.forEach((o, i) => { if (o !== b[i] && rule.looser(o, b[i])) out.push({ rule: rule.name, from: o, to: b[i] }); });
  }
  // `< TOL * 2` is both a scaled bound and a scaled tolerance: one number moved is one finding.
  return out.filter((f, i) => out.findIndex((g) => g.from === f.from && g.to === f.to) === i);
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
    if (raw.startsWith("@@")) { hunk = { removed: [], added: [] }; cur.hunks.push(hunk); continue; }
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
  // Seed: declarations removed from non-test files.
  for (const f of files) if (!isTestFile(f.file)) {
    for (const h of f.hunks) for (const r of h.removed) for (const n of declaredNames(r)) if (gone(f, n)) names.add(n);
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

/** Does exception row `e` excuse finding `r`? The whole line and the excused value, never a substring (#10271). */
export function rowMatches(e, r) {
  if (!e || e.file !== r.file || !e.reason || typeof e.line !== "string") return false;
  if (normLine(e.line) !== normLine(r.line)) return false;
  return r.removed ? e.removed === true : e.removed !== true && e.to === r.to;
}

/** A row FAILS the run when it has no reason, names no excused value, or the tree no longer holds what it excused:
 *  the whole line with `to` among its numbers (a `removed` row only needs its file). */
export function rowRotten(e, text) {
  if (!e?.reason || typeof e.line !== "string" || !e.line.trim() || text == null) return true;
  if (e.removed === true) return false;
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
  const deletedWithSubject = [];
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
    const orphans = [], spare = [];
    for (const h of f.hunks) {
      // Pair by masked form, not index: an inserted comment or line above the edit must not shift the pairing.
      // Exact masks pair first, then comparator-folded ones (`<` edited to `<=`).
      const used = new Set(), paired = new Set();
      for (const form of [mask, cmpMask]) {
        h.added.forEach((add, a) => {
          if (paired.has(a)) return;
          const k = form(add);
          const j = h.removed.findIndex((r, i) => !used.has(i) && form(r) === k);
          if (j < 0) return;
          used.add(j); paired.add(a);
          for (const l of loosenings(h.removed[j], add, { source: src(f.file) })) raw.push({ file: f.file, line: add.trim(), ...l });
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
    // An orphan whose masked twin was added elsewhere in the file moved. The rest count only as a NET drop: each
    // unpaired added assertion in the file partners one (a rewrite, a merge into one deepEqual), so a file that
    // ends with fewer assertions than it had reports that many removed lines, the last ones in diff order.
    const left = orphans.filter((r) => {
      const j = spare.findIndex((a) => a != null && mask(a) === mask(r));
      if (j >= 0) spare[j] = null;
      return j < 0;
    });
    const drop = left.length - spare.filter((a) => a != null && isAssertion(a)).length;
    for (const r of drop > 0 ? left.slice(-drop) : []) {
      raw.push({ file: f.file, line: r.trim(), rule: "assertion removed", from: null, to: null, removed: true });
    }
  }
  const used = new Set();
  const findings = [], excepted = [];
  for (const r of raw) {
    const hit = exceptions.findIndex((e) => rowMatches(e, r));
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
  for (const f of r.findings) console.log(f.removed ? `REMOVED ${f.file}: assertion removed   ${f.line}` : `LOOSENED ${f.file}: ${f.rule} ${f.from} -> ${f.to}   ${f.line}`);
  for (const d of r.deletedWithSubject) console.log(`deleted with its subject ${d.file}: ${d.line}`);
  for (const e of r.excepted) console.log(`excepted ${e.file}: ${e.rule} ${e.from} -> ${e.to} (${e.reason})`);
  for (const e of r.staleExceptions) console.log(`STALE exception ${e.file} ${JSON.stringify(e.line)}: no reason or \`to\`, or its file no longer holds that whole line with that value (fix or delete the row)`);
  console.log(`tolerance-diff: ${r.findings.length} loosened, ${r.excepted.length} excepted, ${r.staleExceptions.length} stale, `
    + `${r.idleExceptions.length} idle exception row(s), ${r.production.length} production file(s) changed`);
  if (r.fail && !cli.has("--advisory")) {
    if (r.staleExceptions.length) console.log("Delete the stale rows from tests/data/tolerance-exceptions.json.");
    console.log("Fix the code, not the assertion. If the looser bound is the right new truth, add a row {file, line (the whole line), to, reason}"
      + " (an assertion removed on purpose: {file, line, removed: true, reason}) to tests/data/tolerance-exceptions.json.");
    process.exit(1);
  }
}

if (isMain(import.meta.url)) main();
