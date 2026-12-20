#!/usr/bin/env node
// skill-cmd-audit.mjs — skills must cite runnable repo scripts with full paths.
// @doc Skills audit: missing tools/ paths on node/bash lines and bare backticked script basenames.
// @skill agent-config
//
//   node tools/check/skill-cmd-audit.mjs            # file:line list; exit 1 on any
//   node tools/check/skill-cmd-audit.mjs --json     # [{ file, line, kind, detail }]
//
// Scans .claude/skills/**/*.md for:
//   • node/bash commands whose tools/ or .claude/ path does not exist on disk
//   • backticks that start with a bare *.mjs | *.cjs | *.sh basename for a script under tools/ or .claude/skills/
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SKILLS_DIR = ".claude/skills";
const USAGE = "usage: node tools/check/skill-cmd-audit.mjs [--json] [--root <dir>]\n" +
  "  flag missing tools/ paths and bare backticked script names in .claude/skills/**/*.md\n" +
  "exit: 0 clean, 1 violations, 2 usage";

const BARE_CMD_START = /^[a-zA-Z0-9._-]+\.(?:mjs|cjs|sh)\b/;

const RUNNABLE_PREFIXES = ["tools/track/", "tools/shot/", ".claude/skills/"];

/** @returns {Set<string>} basenames of scripts agents must spell with a path (track, shot, skill-local). */
export function runnableBasenames(root = ROOT) {
  const names = new Set();
  const relOk = (rel) => RUNNABLE_PREFIXES.some((p) => rel.startsWith(p) || rel.includes(p));
  // scratch/ and artifacts/ hold regenerable output and other tests' temp fixtures (copies of tools/ included),
  // created and deleted while this walk runs: skipping them ended an ENOENT race in tooling-fast.
  (function walk(abs) {
    let ents;
    try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (e) { if (e.code === "ENOENT") return; throw e; }
    for (const ent of ents) {
      if (ent.name === "node_modules" || ent.name === "vendor" || ent.name === ".git") continue;
      if (abs === root && (ent.name === "scratch" || ent.name === "artifacts")) continue;
      const p = path.join(abs, ent.name);
      const rel = path.relative(root, p).split(path.sep).join("/");
      if (ent.isDirectory()) walk(p);
      else if (/\.(?:mjs|cjs|sh)$/.test(ent.name) && relOk(rel)) names.add(ent.name);
    }
  })(root);
  return names;
}

/** @returns {{ file: string, line: number, kind: string, detail: string }[]} */
export function auditMarkdown(relFile, text, { root = ROOT, runnable = runnableBasenames(root) } = {}) {
  const issues = [];
  const lines = String(text).split("\n");
  lines.forEach((line, i) => {
    const lineNo = i + 1;
    for (const m of line.matchAll(/(?:^|\s)node\s+(\S+)/g)) {
      const p = m[1].replace(/[),;.]+$/, "");
      if ((p.startsWith("tools/") || p.startsWith(".claude/")) && !p.includes("<") &&
          !fs.existsSync(path.join(root, p))) {
        issues.push({ file: relFile, line: lineNo, kind: "missing-path", detail: p });
      }
    }
    for (const m of line.matchAll(/(?:^|\s)bash\s+(\S+)/g)) {
      const p = m[1].replace(/[),;.]+$/, "");
      if (p.startsWith("tools/") && !p.includes("<") && !fs.existsSync(path.join(root, p))) {
        issues.push({ file: relFile, line: lineNo, kind: "missing-path", detail: p });
      }
    }
    for (const m of line.matchAll(/`([^`]+)`/g)) {
      const inner = m[1].trim();
      if (!BARE_CMD_START.test(inner)) continue;
      const name = inner.match(/^([a-zA-Z0-9._-]+\.(?:mjs|cjs|sh))\b/)?.[1];
      if (name && runnable.has(name)) {
        issues.push({ file: relFile, line: lineNo, kind: "bare-script", detail: name });
      }
    }
  });
  return issues;
}

function walkSkillMarkdown(root) {
  const dir = path.join(root, SKILLS_DIR);
  const out = [];
  (function walk(abs, rel = SKILLS_DIR) {
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = path.join(rel, ent.name).split(path.sep).join("/");
      const a = path.join(abs, ent.name);
      if (ent.isDirectory()) walk(a, r);
      else if (ent.name.endsWith(".md")) out.push(r);
    }
  })(dir);
  return out.sort();
}

/** @returns {{ file: string, line: number, kind: string, detail: string }[]} */
export function auditSkills(root = ROOT) {
  const runnable = runnableBasenames(root);
  const issues = [];
  for (const rel of walkSkillMarkdown(root)) {
    issues.push(...auditMarkdown(rel, fs.readFileSync(path.join(root, rel), "utf8"), { root, runnable }));
  }
  return issues.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.kind.localeCompare(b.kind));
}

export function formatIssue(i) {
  return `${i.file}:${i.line} ${i.kind} ${i.detail}`;
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); process.exit(0); }
  const ri = argv.indexOf("--root");
  const root = ri >= 0 ? path.resolve(argv[ri + 1] || "") : ROOT;
  const flags = new Set(["--json", "--root"]);
  const positional = argv.filter((a, i) => !flags.has(a) && (argv[i - 1] !== "--root" || a === "--root"));
  if (ri >= 0 && !argv[ri + 1]) { console.error(USAGE); process.exit(2); }
  if (positional.length) { console.error(USAGE); process.exit(2); }
  const issues = auditSkills(root);
  if (argv.includes("--json")) console.log(JSON.stringify(issues, null, 1));
  else if (issues.length) console.log(issues.map(formatIssue).join("\n"));
  else console.log("skill-cmd-audit: ok — no bare or stale script citations in skills");
  process.exit(issues.length ? 1 : 0);
}