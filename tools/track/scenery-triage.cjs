#!/usr/bin/env node
// scenery-triage.cjs — audit one circuit; on a float/ground FAIL, run the `--why` pass and show the emitting source.
// @doc One-call scenery triage: audit-circuit, then float/ground --why and each emitting js/ line with source.
// @skill scenery-dress
//
// Steps 1-2 of scenery-dress float-fix.md are mechanical: audit, find the emitting call, read it. This does them in
// order and stops at the source. It never edits; the fix (gap, len, anchor(), split stand, per-tree emitter) is yours.
// `--force` runs the --why passes even when the audit is green (a floater under THRESH, a footprint advisory).
//
//   node tools/track/scenery-triage.cjs spa
//   node tools/track/scenery-triage.cjs spa --force --context 5
//   node tools/track/scenery-triage.cjs spa --json
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { operands, refuseExtra } = require("../lib/one-circuit.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const HELP = `scenery-triage — audit, then the --why source lines behind a float/ground FAIL (no browser)

  node tools/track/scenery-triage.cjs <id> [--force] [--context 3] [--max 8] [--json]

  --force    run float-audit --why and ground-audit --why even when the audit passes
  --context  source lines shown either side of each emitting line (default 3)
  --max      most source locations printed (default 8)

Exit 1 when the audit fails. Owned by scenery-dress.`;

/** The names of failing checks in an audit-circuit --json report. */
function failingChecks(report) {
  return Object.entries((report && report.checks) || {}).filter(([, c]) => c && c.ok === false).map(([n]) => n);
}

/** Every `path/file.js:<line>` in a --why text, deduped in first-seen order, circuit scenery files first. */
function sourceRefs(text) {
  const seen = new Map();
  for (const m of String(text).matchAll(/([\w./-]+\.js):(\d+)/g)) {
    const file = m[1].replace(/^.*?\bjs\//, "").replace(/^\.\//, "");
    const key = `${file}:${m[2]}`;
    if (!seen.has(key)) seen.set(key, { file, line: +m[2], hits: 0 });
    seen.get(key).hits++;
  }
  const refs = [...seen.values()];
  const own = (r) => (/^circuits\//.test(r.file) ? 0 : 1);
  return refs.sort((a, b) => own(a) - own(b) || b.hits - a.hits);
}

/** Lines [line-ctx, line+ctx] of `src` (1-based), each "  NNN| text", the target line marked with ">". */
function snippet(src, line, ctx = 3) {
  const lines = String(src).split("\n");
  const out = [];
  for (let i = Math.max(1, line - ctx); i <= Math.min(lines.length, line + ctx); i++)
    out.push(`${i === line ? ">" : " "}${String(i).padStart(5)}| ${lines[i - 1]}`);
  return out.join("\n");
}

function runTool(rel, args) {
  try { return execFileSync(process.execPath, [path.join(ROOT, rel), ...args], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { return `${e.stdout || ""}${e.stderr || ""}`; }   // a failing audit still prints its report
}

function main(argv) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) { console.log(HELP); return; }
  const values = ["--context", "--max"];
  refuseExtra("scenery-triage", argv, { values, all: false });
  const id = operands(argv, values)[0];
  const num = (n, d) => { const i = argv.indexOf(`--${n}`); const v = i >= 0 ? +argv[i + 1] : NaN; return Number.isFinite(v) ? v : d; };
  const ctx = num("context", 3), max = num("max", 8), json = argv.includes("--json");
  const raw = runTool("tools/track/audit-circuit.cjs", [id, "--json"]);
  let report;
  try { report = JSON.parse(raw.slice(raw.indexOf("{"))); }
  catch (_) { throw new Error(`scenery-triage: audit-circuit gave no JSON:\n${raw.slice(0, 2000)}`); }
  const failing = failingChecks(report);
  const why = {};
  if (failing.includes("float") || argv.includes("--force")) why.float = runTool("tools/track/float-audit.cjs", [id, "--why"]);
  if (failing.includes("ground") || argv.includes("--force")) why.ground = runTool("tools/track/ground-audit.cjs", [id, "--why"]);
  const refs = sourceRefs(Object.values(why).join("\n")).slice(0, max).map((r) => {
    const abs = path.join(ROOT, "js", r.file);
    return { ...r, snippet: fs.existsSync(abs) ? snippet(fs.readFileSync(abs, "utf8"), r.line, ctx) : null };
  });
  if (!report.ok) process.exitCode = 1;
  if (json) { console.log(JSON.stringify({ id, ok: report.ok, failing, checks: report.checks, why, refs }, null, 2)); return; }
  console.log(`${id}: audit ${report.ok ? "PASS" : "FAIL"}${failing.length ? ` (${failing.join(", ")})` : ""}`);
  for (const [n, c] of Object.entries(report.checks || {})) console.log(`  ${c.ok ? "ok  " : "FAIL"} ${n.padEnd(9)} ${String(c.summary || "").trim()}`);
  for (const [n, text] of Object.entries(why)) {
    console.log(`\n--- ${n}-audit --why`);
    console.log(text.trim().split("\n").slice(0, 40).join("\n"));
  }
  for (const r of refs) console.log(`\njs/${r.file}:${r.line}  (${r.hits} hit${r.hits === 1 ? "" : "s"})\n${r.snippet || "  (file not found)"}`);
  if (!Object.keys(why).length) console.log("no float/ground failure: nothing to trace (--force traces anyway)");
}

module.exports = { failingChecks, sourceRefs, snippet };

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { process.stderr.write(`${(e && e.message) || e}\n`); process.exitCode = 2; }
}
