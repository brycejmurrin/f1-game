#!/usr/bin/env node
// @doc Reorg helper for `game.js` extractions: free-reference analysis of a line range, rewritten against `G.<name>` (`--out`).
// @skill slim-bloat
/* extract-module.mjs — reorg helper: analyse a line range of a source file for
   extraction into an IIFE module. Parses the range as a program (wrapping it in
   a function if needed), lists FREE references (eslint-scope, program scope
   only), and — given a comma-separated list of known mutable closure lets —
   emits the range with those references rewritten to G.<name> (shorthand
   properties expanded), plus the getter/setter lines the G façade needs.

   Usage:
     node tools/check/extract-module.mjs <file> <startLine> <endLine>            # analyse only
     node tools/check/extract-module.mjs <file> <start> <end> --mutable a,b,c \
          --out artifacts/tmp/body.js --g-out artifacts/tmp/g.txt         # rewrite

   The analyse pass prints FREE names sorted, each tagged with its declaration
   in the file (`name×count:let|const|var|function|class|param|global`), then a
   `= mutable N` line naming the let/var ones: the `--mutable` list for the
   rewrite pass. Used for the js/game.js and js/track/tracks.js splits. */
import { readFileSync, writeFileSync } from "node:fs";
import * as espree from "espree";
import * as eslintScope from "eslint-scope";

const [file, startS, endS, ...rest] = process.argv.slice(2);
if (file === "--help" || file === "-h") {
  console.log("usage: extract-module.mjs <file> <startLine> <endLine> [--mutable a,b] [--out f] [--g-out f]\n" +
    "       extract-module.mjs --rank <file> [--top N] [--min-lines N] [--json]   # whole top-level functions, fewest boundary crossings first");
  process.exit(0);
}
if (file === "--rank") {
  // --rank (skill-creator review 2026-12-12, slim-bloat): name×crossings per top-level function (tools/lib/function-crossings.mjs).
  // --min-lines (skill audit 2026-12-14): an OVER file needs a carve at least as long as its overage; unfiltered,
  // the cheapest rows are 1-line helpers that cannot clear the ceiling.
  const { rankFunctions, rankLines } = await import("../lib/function-crossings.mjs");
  const argv = process.argv.slice(3), ti = argv.indexOf("--top"), mi = argv.indexOf("--min-lines");
  const target = argv.find((a, i) => !a.startsWith("--") && (ti < 0 || i !== ti + 1) && (mi < 0 || i !== mi + 1));
  const top = ti >= 0 ? Number(argv[ti + 1]) : 40, minLines = mi >= 0 ? Number(argv[mi + 1]) : 1;
  if (!target || !(top > 0) || !(minLines > 0)) { console.error("usage: extract-module.mjs --rank <file> [--top N] [--min-lines N] [--json]"); process.exit(1); }
  let all;
  try { all = rankFunctions(readFileSync(target, "utf8")); }
  catch (e) { console.error(`--rank ${target}: ${e.message}`); process.exit(1); }
  const rows = all.filter((r) => r.lines >= minLines);
  const kept = minLines > 1 ? `${rows.length} of ${all.length} (≥${minLines} lines)` : `${all.length}`;
  console.log(argv.includes("--json") ? JSON.stringify(rows.slice(0, top), null, 1)
    : [...rankLines(rows, { top }), `= rank ${kept} top-level functions in ${target} (out = file-scope names used, in = references from the rest of the file)`].join("\n"));
  process.exit(0);
}
if (!file || !startS || !endS) {
  console.error("usage: extract-module.mjs <file> <startLine> <endLine> [--mutable a,b] [--out f] [--g-out f]");
  process.exit(1);
}
const args = {};
for (let i = 0; i < rest.length; i += 2) {
  if (!["--mutable", "--out", "--g-out"].includes(rest[i]) || !rest[i + 1] || rest[i + 1].startsWith("--")) {
    console.error(`Unknown option or missing value: ${rest[i]}`); process.exit(1);
  }
  args[rest[i]] = rest[i + 1];
}
const mutable = new Set((args["--mutable"] || "").split(",").filter(Boolean));

const lines = readFileSync(file, "utf8").split("\n");
const start = Number(startS), end = Number(endS);
if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > lines.length) {
  console.error(`Line range must be positive integers with start <= end <= ${lines.length}`); process.exit(1);
}
let block = lines.slice(start - 1, end).join("\n");
if (!block.trim()) { console.error("Requested range contains no source"); process.exit(1); }

// A bare statement list parses fine as a program; expressions/object bodies
// would need wrapping — caller passes whole functions/statements, so parse raw.
let ast;
try { ast = espree.parse(block, { ecmaVersion: 2023, range: true }); }
catch (e) {
  console.error(`range ${start}-${end} of ${file} does not parse as a program (${e.message}); pass whole functions or statements`);
  process.exit(1);
}
const shorthandAt = new Set();
(function walk(n) {
  if (!n || typeof n.type !== "string") return;
  if (n.type === "Property" && n.shorthand && n.value && n.value.type === "Identifier")
    shorthandAt.add(n.value.range[0]);
  for (const k of Object.keys(n)) {
    const v = n[k];
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v.type === "string") walk(v);
  }
})(ast);
const sm = eslintScope.analyze(ast, { ecmaVersion: 2023, sourceType: "script" });
const globalScope = sm.acquire(ast);

const BUILTINS = new Set(["Array","Object","Math","JSON","Number","String","Boolean","Infinity","NaN","undefined","isFinite","isNaN","parseInt","parseFloat","window","document","performance","localStorage","fetch","console","requestAnimationFrame","setTimeout","clearTimeout","Float32Array","Uint8Array","Uint16Array","Uint32Array","Map","Set","WeakMap","Promise","URL","navigator","Date","Error","Event","Image","alert","location"]);

if (!mutable.size) {
  const free = new Map();
  for (const ref of globalScope.through) {
    const n = ref.identifier.name;
    if (!BUILTINS.has(n)) free.set(n, (free.get(n) || 0) + 1);
  }
  // Tag each name by its declaration in the whole file (skill audit 2026-12-14): the let/var ones are the `G`
  // accessors the carve costs. A file that does not parse whole keeps the untagged list.
  let kinds = null;
  try { kinds = (await import("../lib/function-crossings.mjs")).declKinds(lines.join("\n")); } catch { kinds = null; }
  const rows = [...free.entries()].sort((a, b) => b[1] - a[1]);
  console.log(rows.map(([n, c]) => kinds ? `${n}×${c}:${kinds.get(n) || "global"}` : `${n}×${c}`).join(" "));
  if (kinds) {
    const mut = rows.map(([n]) => n).filter((n) => ["let", "var"].includes(kinds.get(n)));
    console.log(`= mutable ${mut.length}${mut.length ? ` (--mutable ${mut.join(",")})` : ""}`);
  }
  process.exit(0);
}

const edits = [];
for (const ref of globalScope.through) {
  const id = ref.identifier;
  if (!mutable.has(id.name)) continue;
  const sh = shorthandAt.has(id.range[0]);
  edits.push({ from: id.range[0], to: id.range[1], text: sh ? `${id.name}: G.${id.name}` : `G.${id.name}` });
}
edits.sort((a, b) => b.from - a.from);
for (const e of edits) block = block.slice(0, e.from) + e.text + block.slice(e.to);
console.log("rewrote", edits.length, "refs");
if (args["--out"]) writeFileSync(args["--out"], block);
if (args["--g-out"]) {
  writeFileSync(args["--g-out"], [...mutable].map(n =>
    `  get ${n}() { return ${n}; }, set ${n}(v) { ${n} = v; },`).join("\n"));
}
