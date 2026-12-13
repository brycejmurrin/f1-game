#!/usr/bin/env node
// @doc Runtime-hunt note skeleton: header, Method, impact-ranked findings table and Hand-off block.
// @skill runtime-hunt
//
// runtime-hunt SKILL.md step 5 names the note, its ranked table and the Hand-off section; every hunt re-typed them.
//
//   node tools/docs/hunt-note.mjs --mode perf [--title "..."] [--findings rows.json] [--date YYYY-MM-DD] [--sha <sha>]
//        [--write] [--json]
//   rows.json: [{ "repro": "...", "at": "<file>:<line>", "mechanism": "...", "impact": "black", "fix": "...",
//                 "test": "...", "measured": true }, ...]   impact: crash | black | freeze | hitch | leak | noise
// Prints the markdown (or writes it with --write; an existing note is never overwritten). The date defaults to
// today in Pacific time, the sha to HEAD. A row without `measured: true` gets `est.` (SKILL.md: a number without
// the command that produced it is est.).
import fs from "node:fs";
import path from "node:path";
import { gitTry, ROOT } from "../lib/git-run.mjs";
import { strictFlags } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";

export const IMPACT_ORDER = ["crash", "black", "freeze", "hitch", "leak", "noise"];

export const pacificDate = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

export function noteName(mode, date) {
  const m = String(mode || "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!m) throw new Error("--mode: a word such as perf, play or race-entry");
  // Round-trip the date so 2026-13-45 and 2026-02-30 fail here, not as a bare RangeError or a rollover (#11538 m3c).
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T12:00:00Z`) : null;
  const ok = d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
  if (!ok) throw new Error(`--date: YYYY-MM-DD, a real calendar day (got ${date})`);
  return `RUNTIME-HUNT-${m}-${date}.md`;
}

/** Stable sort by impact rank; unknown impacts sink to the bottom, then input order. */
export function rankRows(rows) {
  const rank = (r) => { const i = IMPACT_ORDER.indexOf(String(r.impact || "").toLowerCase()); return i < 0 ? IMPACT_ORDER.length : i; };
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);
}

const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ").trim() || "?";

export function renderNote({ mode, title, date, sha, rows = [] }) {
  const ranked = rankRows(rows);
  const table = ranked.map((r, i) => `| ${i + 1} | ${cell(r.repro)} | ${cell(r.at)} | ${cell(r.mechanism)} | ${cell(r.impact)}${r.measured ? "" : " (est.)"} | ${cell(r.fix)} | ${cell(r.test)} |`);
  const reMeasure = (() => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 60); return d.toISOString().slice(0, 10); })();
  return [
    `# Runtime hunt ${String(mode).toUpperCase()}: ${title || "<what a player feels>"}, ${date}`,
    "",
    `Kind: measurement · Re-measure-by: ${reMeasure}`,
    "",
    `Summary: Measured on tip \`${String(sha || "?").slice(0, 8)}\` in <browser / backend / adapter, viewport>. <one paragraph>.`,
    "",
    "## Method",
    "",
    "<mode, passes (one browser per pass), flows or repeat loop, hooks read; exact commands>",
    "",
    "## Findings (ranked)",
    "",
    "Ranked by player impact: crash/black > freeze/hitch > leak growth > log noise. Only finding-verifier CONFIRMED rows rank.",
    "",
    "| # | Repro (exact calls) | file:line | Mechanism (trigger → effect) | Player impact | Fix sketch | Test that would catch it |",
    "|---|---|---|---|---|---|---|",
    ...(table.length ? table : ["| 1 | ? | ? | ? | ? | ? | ? |"]),
    "",
    "## Needs the browser (not settled)",
    "",
    "<NEEDS-BROWSER rows this pass could not settle, named>",
    "",
    "## Hand-off",
    "",
    "```handoff",
    `note: docs/notes/${noteName(mode, date)}`,
    `sha: ${sha || "?"}`,
    "gpu-census: track=<id> images=<macos-latest> entry=<…> mem_cycles=<n>   # orchestrator dispatches (steward §CI)",
    "apex-cmd: {\"cmd\":\"frames\",\"args\":{\"seconds\":20}}   # phone-bridge, the orchestrator sends",
    "tracking-issue: <#n, source:hunt + areas>",
    "```",
    "",
  ].join("\n");
}

const USAGE = `usage: node tools/docs/hunt-note.mjs --mode <perf|play|slug> [--title text] [--findings rows.json]
       [--date YYYY-MM-DD] [--sha sha] [--write] [--json]
  Prints the runtime-hunt note skeleton; --write saves docs/notes/RUNTIME-HUNT-<MODE>-<date>.md (never overwrites).`;

if (isMain(import.meta.url)) {
  const f = strictFlags(process.argv.slice(2), ["--mode", "--title", "--findings", "--date", "--sha", "--write", "--json"], USAGE);
  try {
    const date = f.flag("--date", pacificDate());
    const mode = f.flag("--mode");
    const name = noteName(mode, date);
    const rows = f.flag("--findings") ? JSON.parse(fs.readFileSync(f.flag("--findings"), "utf8")) : [];
    if (!Array.isArray(rows)) throw new Error("--findings: a JSON array of rows");
    const md = renderNote({ mode, title: f.flag("--title"), date, sha: f.flag("--sha", gitTry(["rev-parse", "HEAD"], { trim: true })), rows });
    const file = path.join(ROOT, "docs/notes", name);
    if (f.has("--write")) {
      if (fs.existsSync(file)) throw new Error(`exists, not overwritten: docs/notes/${name}`);
      fs.writeFileSync(file, md);
    }
    if (f.has("--json")) console.log(JSON.stringify({ file: `docs/notes/${name}`, written: f.has("--write"), rows: rankRows(rows).length, markdown: md }, null, 2));
    else console.log(f.has("--write") ? `wrote docs/notes/${name} (${rows.length} rows)` : md);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
