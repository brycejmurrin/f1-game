#!/usr/bin/env node
// verify-paths.mjs — check cited paths exist; path:line and the index.html script index (#13524 PR 4).
// @doc Path checker: OK or MISSING (did you mean), accepts path:line, prints the index.html script index.
// @section runner
// @skill check-changes
//
//   node tools/ci/verify-paths.mjs <path>…
//   node tools/ci/verify-paths.mjs --scripts
//
// Read-only. Exit: 0 every path OK, 1 a path is MISSING, 2 usage.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { eagerScriptsOf } from "../check/boot-wall.mjs";
import { CliArgError, makeFlags } from "../lib/cli-args.mjs";
import { editDistance, formatUnknownArgument, usageLine } from "./lib/arg-hint.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const KNOWN_FLAGS = ["--scripts", "--json", "--help", "-h"];
const USAGE = `${usageLine("node tools/ci/verify-paths.mjs", ["[--scripts]", "[--json]", "<path>…"])}
  <path>     repo-relative file, optionally path:line or path:start-end
  --scripts  print the index.html eager script index
  --json     json keys: rows, scripts
exit: 0 all OK, 1 a path is MISSING, 2 usage`;

const CITE = /^(.*?)(?::(\d{1,6})(?:[-–](\d{1,6}))?)?$/;

export function parseCite(raw) {
  const s = String(raw || "").replace(/\\/g, "/").replace(/^\.\//, "");
  const m = CITE.exec(s);
  if (!m || !m[1]) return { raw: s, file: s, line: null, end: null };
  return { raw: s, file: m[1], line: m[2] ? Number(m[2]) : null, end: m[3] ? Number(m[3]) : (m[2] ? Number(m[2]) : null) };
}

function trackedFiles(cwd = ROOT) {
  try {
    return execFileSync("git", ["ls-files"], { cwd, encoding: "utf8" }).split("\n").filter(Boolean);
  } catch { return []; }
}

export function suggestPath(missing, pool, { max = 3, maxEdits = 3 } = {}) {
  const base = path.posix.basename(missing);
  return pool
    .map((p) => ({ p, d: Math.min(editDistance(missing, p), editDistance(base, path.posix.basename(p))) }))
    .filter((x) => x.d > 0 && x.d <= maxEdits)
    .sort((a, b) => a.d - b.d || a.p.localeCompare(b.p))
    .slice(0, max)
    .map((x) => x.p);
}

export function scriptIndex(html) {
  return eagerScriptsOf(html).map((src, i) => ({ index: i, src }));
}

function lineCount(abs) {
  const text = fs.readFileSync(abs, "utf8");
  if (!text) return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/** Check one cite against disk. Pure aside from fs/git pool. */
export function checkPath(raw, { cwd = ROOT, pool = null, scripts = null } = {}) {
  const cite = parseCite(raw);
  const abs = path.join(cwd, cite.file);
  const exists = fs.existsSync(abs) && fs.statSync(abs).isFile();
  const files = pool || trackedFiles(cwd);
  const htmlPath = path.join(cwd, "index.html");
  const index = scripts || (fs.existsSync(htmlPath) ? scriptIndex(fs.readFileSync(htmlPath, "utf8")) : []);
  const script = index.find((s) => s.src === cite.file || s.src.endsWith("/" + cite.file));
  if (!exists) {
    const near = suggestPath(cite.file, files);
    return { status: "MISSING", path: cite.raw, file: cite.file, line: cite.line, didYouMean: near, scriptIndex: script ? script.index : null };
  }
  if (cite.line != null) {
    const n = lineCount(abs);
    if (cite.line < 1 || cite.line > n || (cite.end != null && cite.end > n)) {
      return { status: "MISSING", path: cite.raw, file: cite.file, line: cite.line, reason: `line ${cite.line} is outside 1..${n}`, didYouMean: [], scriptIndex: script ? script.index : null };
    }
  }
  return { status: "OK", path: cite.raw, file: cite.file, line: cite.line, didYouMean: [], scriptIndex: script ? script.index : null };
}

export function formatRow(row) {
  if (row.status === "OK") {
    const extra = row.scriptIndex != null ? `  script index ${row.scriptIndex}` : "";
    return `OK ${row.path}${extra}`;
  }
  const hint = row.didYouMean?.length ? ` (did you mean: ${row.didYouMean.join(", ")})` : row.reason ? ` (${row.reason})` : "";
  return `MISSING ${row.path}${hint}`;
}

export function main(argv, { cwd = ROOT, log = console.log, err = console.error } = {}) {
  const flags = new Set(), paths = [];
  try { makeFlags(argv, KNOWN_FLAGS); } catch (e) {
    if (!(e instanceof CliArgError)) throw e;
    const unk = argv.find((a) => a.startsWith("-") && !KNOWN_FLAGS.includes(a.split("=")[0]));
    err(`${unk ? formatUnknownArgument(unk, { known: KNOWN_FLAGS, usage: USAGE.split("\n")[0], kind: "option" }) : e.message}\n${USAGE}`);
    return 2;
  }
  for (const a of argv) {
    if (a === "--help" || a === "-h") { log(USAGE); return 0; }
    if (a === "--scripts" || a === "--json") flags.add(a);
    else if (a.startsWith("-")) { err(`${formatUnknownArgument(a, { known: KNOWN_FLAGS, usage: USAGE.split("\n")[0], kind: "option" })}\n${USAGE}`); return 2; }
    else paths.push(a);
  }
  if (!paths.length && !flags.has("--scripts")) { err(USAGE); return 2; }
  const htmlPath = path.join(cwd, "index.html");
  const scripts = fs.existsSync(htmlPath) ? scriptIndex(fs.readFileSync(htmlPath, "utf8")) : [];
  const pool = trackedFiles(cwd);
  const rows = paths.map((p) => checkPath(p, { cwd, pool, scripts }));
  const wantScripts = flags.has("--scripts") || paths.some((p) => parseCite(p).file === "index.html");
  if (flags.has("--json")) {
    log(JSON.stringify({ rows, scripts: wantScripts ? scripts : [] }, null, 2));
  } else {
    for (const r of rows) log(formatRow(r));
    if (wantScripts) {
      log("index.html script index:");
      for (const s of scripts) log(`  ${s.index}  ${s.src}`);
    }
  }
  return rows.some((r) => r.status === "MISSING") ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
