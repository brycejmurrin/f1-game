#!/usr/bin/env node
// boot-pack.mjs — one boot pack before the first edit: tip, tree, issue, claims, PR, tests, skills (#13524 PR 4).
// @doc Boot pack: tip, ahead/behind, tree, issue + last 5 claims, PR files, pick-tests, skills/rules, PR-body reminder.
// @section runner
// @skill check-changes
//
//   node tools/ci/boot-pack.mjs --issue <n> [--pr <p>] [--json]
//
// Read-only. Fetches origin/<deploy> when the remote is reachable, then prints
// the facts a launched session used to gather across many calls. Exit: 0 ok,
// 2 usage, 3 GitHub cannot judge.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { api } from "./github-api.mjs";
import { readIssue } from "./gh-comments.mjs";
import { collect, DEPLOY } from "./session-status.mjs";
import { fetchPr } from "./ci-watch.mjs";
import { prRow, line as prLine } from "./pr-line.mjs";
import { claimRe } from "./open-pr.mjs";
import { CliArgError, makeFlags } from "../lib/cli-args.mjs";
import { formatUnknownArgument, usageLine } from "./lib/arg-hint.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const KNOWN_FLAGS = ["--issue", "--pr", "--json", "--help", "-h"];
const USAGE = `${usageLine("node tools/ci/boot-pack.mjs", ["--issue", "<n>", "[--pr", "<p>]", "[--json]"])}
  --issue <n>  issue body and the last 5 claim comments
  --pr <p>     PR status and changed files
  --json       json keys: tip, branch, ahead, behind, dirty, issue, claims, pr, pickTests, skills, rules, reminder
exit: 0 ok, 2 usage, 3 cannot judge`;

const SKILL_HINTS = [
  { skill: "check-changes", re: /tools\/ci|pick-tests|ratchet|tooling-fast|verify-change|groups\.json/i, rules: [".cursor/rules/ci-tools.mdc"] },
  { skill: "tune-physics", re: /physics|handling|grip|\bsetup\b/i, rules: [".cursor/rules/game-code.mdc"] },
  { skill: "ui-menu-a11y", re: /menu|modal|focus|a11y|HUD/i, rules: [".cursor/rules/game-code.mdc"] },
  { skill: "garage-parts-livery", re: /garage|livery|decal|\bparts\b/i, rules: [".cursor/rules/game-code.mdc"] },
  { skill: "renderer-debug", re: /\bTLX\b|\bGLX\b|\bWGX\b|renderer|shader|draw-call/i, rules: [".cursor/rules/render-tlx.mdc", ".cursor/rules/render-glx.mdc", ".cursor/rules/render-wgx.mdc"] },
  { skill: "code-nav", re: /apex-lsp|load order|symbol caller/i, rules: [".cursor/rules/js-nav.mdc"] },
  { skill: "survey-track", re: /circuit|scenery|\btrack\b/i, rules: [".cursor/rules/game-code.mdc"] },
  { skill: "ai-racecraft", re: /racecraft|pacing|\bAI\b/i, rules: [] },
  { skill: "mcp-probe", re: /live canvas|browser probe|mcp-probe/i, rules: [] },
  { skill: "steward", re: /pull request|\bPR\b|claim|draft/i, rules: [".cursor/rules/apex-shared.mdc"] },
];

const PATH_RULES = [
  [/^js\//, [".cursor/rules/js-nav.mdc", ".cursor/rules/game-code.mdc"]],
  [/^css\//, [".cursor/rules/game-code.mdc"]],
  [/^tools\/ci\//, [".cursor/rules/ci-tools.mdc"]],
  [/^js\/render\/glx\//, [".cursor/rules/render-glx.mdc"]],
  [/^js\/render\/three\//, [".cursor/rules/render-tlx.mdc"]],
  [/^js\/render\/webgpu\//, [".cursor/rules/render-wgx.mdc"]],
  [/^\.claude\//, [".cursor/rules/claude-config.mdc"]],
];

function git(args, { cwd = ROOT } = {}) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  return r.status === 0 ? String(r.stdout || "").trim() : "";
}

function parseArgv(argv) {
  const out = { issue: null, pr: null, json: false, help: false, error: null };
  try { makeFlags(argv, KNOWN_FLAGS); } catch (e) {
    if (!(e instanceof CliArgError)) throw e;
    const unk = argv.find((a) => a.startsWith("-") && !KNOWN_FLAGS.includes(a.split("=")[0]));
    out.error = unk ? formatUnknownArgument(unk, { known: KNOWN_FLAGS, usage: USAGE.split("\n")[0] }) : e.message;
    return out;
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--json") out.json = true;
    else if (a === "--issue" || a === "--pr") {
      const v = argv[++i];
      if (!v || v.startsWith("-") || !/^\d{1,7}$/.test(v)) { out.error = `${a} needs a number`; return out; }
      out[a.slice(2)] = v;
    } else if (a.startsWith("-")) {
      out.error = formatUnknownArgument(a, { known: KNOWN_FLAGS, usage: USAGE.split("\n")[0] });
      return out;
    } else { out.error = `unexpected argument ${a}`; return out; }
  }
  if (!out.help && !out.issue) out.error = "--issue <n> is required";
  return out;
}

function fetchTip({ cwd = ROOT, fetch = true } = {}) {
  if (fetch) spawnSync("git", ["fetch", "origin", DEPLOY], { cwd, encoding: "utf8", timeout: 20000 });
  const tip = git(["rev-parse", `origin/${DEPLOY}`], { cwd }) || git(["rev-parse", DEPLOY], { cwd }) || null;
  return tip;
}

function pickPreview({ cwd = ROOT, run = spawnSync } = {}) {
  const r = run(process.execPath, [path.join(ROOT, "tools/ci/pick-tests.mjs"), "--json"], { cwd, encoding: "utf8" });
  try { return JSON.parse(String(r.stdout || "").trim() || "{}"); }
  catch { return { reason: "unreadable", files: [], groups: [], error: String(r.stderr || r.stdout || "pick-tests failed") }; }
}

function skillHits(text, files = []) {
  const blob = `${text}\n${files.join("\n")}`;
  const skills = [], rules = new Set([".cursor/rules/path-index.mdc", ".cursor/rules/apex-shared.mdc"]);
  for (const h of SKILL_HINTS) {
    if (h.re.test(blob)) {
      skills.push(`.claude/skills/${h.skill}/SKILL.md`);
      for (const r of h.rules) rules.add(r);
    }
  }
  for (const f of files) for (const [re, list] of PATH_RULES) if (re.test(f)) for (const r of list) rules.add(r);
  if (!skills.includes(".claude/skills/steward/SKILL.md")) skills.unshift(".claude/skills/steward/SKILL.md");
  return { skills: [...new Set(skills)], rules: [...rules].filter((p) => fs.existsSync(path.join(ROOT, p))).sort() };
}

function claimComments(comments, n) {
  const re = claimRe(n);
  return (comments || []).filter((c) => re.test(String(c.body || ""))).slice(-5);
}

/** Gather the boot pack. Inject `request`, `status`, `pick`, `fetch` in tests. */
export function pack({ issue, pr = null, request = api, status = collect, pick = pickPreview, fetch = true, cwd = ROOT } = {}) {
  const tip = fetchTip({ cwd, fetch });
  const st = status();
  const issueRead = readIssue(issue, { last: 200, request });
  if (issueRead.error) return { error: issueRead.error, exit: 3 };
  const claims = claimComments(issueRead.doc.comments, issue);
  let prInfo = null;
  if (pr) {
    const got = fetchPr(pr, request);
    if (got.error) return { error: `pulls/${pr}: ${got.error}`, exit: 3 };
    const files = request(`pulls/${pr}/files?per_page=100`);
    prInfo = {
      ...prRow(got.pr),
      line: prLine(got.pr),
      files: files.error ? [] : (files.json || []).map((x) => ({ file: x.filename, status: x.status, additions: x.additions, deletions: x.deletions })),
      filesError: files.error || null,
    };
  }
  const pickTests = pick({ cwd });
  const files = [...(pickTests.files || []), ...((prInfo && prInfo.files) || []).map((f) => f.file)];
  const hints = skillHits(`${issueRead.doc.issue.title}\n${issueRead.doc.issue.body}`, files);
  return {
    tip,
    branch: st.branch,
    ahead: st.ahead,
    behind: st.behind,
    dirty: st.dirty,
    issue: issueRead.doc.issue,
    claims,
    pr: prInfo,
    pickTests,
    skills: hints.skills,
    rules: hints.rules,
    reminder: {
      changelog: "CHANGELOG: no player-facing change  (or docs/changelog.d/<slug>.md for a player-facing change)",
      bodyLine1: "OWNED: <paths> (green: <tests/unit/*.test.mjs>)",
      refs: `Refs #${issue}`,
    },
  };
}

export function render(doc) {
  const out = [];
  out.push(`tip: ${doc.tip || "(unknown — run git fetch origin " + DEPLOY + ")"}`);
  out.push(`branch: ${doc.branch}  ahead ${doc.ahead ?? "?"} / behind ${doc.behind ?? "?"}`);
  out.push(`working tree: ${doc.dirty?.length ? `${doc.dirty.length} dirty` : "clean"}`);
  if (doc.dirty?.length) for (const d of doc.dirty.slice(0, 20)) out.push(`  ${d}`);
  const i = doc.issue;
  out.push("", `#${i.number} [${i.state}] ${i.title}`, i.body.trim() || "(no body)");
  out.push("", `--- last ${doc.claims.length} claim comment(s)`);
  for (const c of doc.claims) {
    out.push(`[${c.at}] ${c.author}: ${c.url}`);
    for (const l of String(c.body || "").split("\n").slice(0, 6)) out.push(`  ${l}`);
  }
  if (doc.pr) {
    out.push("", doc.pr.line || `PR #${doc.pr.number}`);
    for (const f of doc.pr.files || []) out.push(`  +${f.additions} -${f.deletions} ${f.file}`);
    if (doc.pr.filesError) out.push(`  files: ${doc.pr.filesError}`);
  }
  const p = doc.pickTests || {};
  out.push("", `pick-tests: ${p.reason || "?"}  groups: ${(p.groups || []).join(", ") || "(none)"}`);
  out.push(`skills: ${doc.skills.join(", ")}`);
  out.push(`rules: ${doc.rules.join(", ")}`);
  out.push("", doc.reminder.bodyLine1, doc.reminder.changelog, doc.reminder.refs);
  return out.join("\n");
}

export function main(argv, deps = {}) {
  const a = parseArgv(argv);
  if (a.help) { (deps.log || console.log)(USAGE); return 0; }
  if (a.error) { (deps.err || console.error)(`${a.error}\n${USAGE}`); return 2; }
  const doc = pack({ issue: a.issue, pr: a.pr, ...deps });
  if (doc.error) { (deps.err || console.error)(`boot-pack: ${doc.error}`); return doc.exit || 3; }
  (deps.log || console.log)(a.json ? JSON.stringify(doc, null, 2) : render(doc));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
