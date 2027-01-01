#!/usr/bin/env node
// Classify a changed-path list for CI step skips (docs / css / code).
// @doc PR diff kind: docs-only, css-only (plus prose), or code — step-level skips, never a pull_request paths filter.
import { gitOut } from "../lib/git-run.mjs";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// PROSE, NOT "UNDER AN AGENT DIRECTORY". The agent trees hold executable config
// as well as prose: .claude/hooks/*.sh, .claude/settings*.json, skill scripts
// (*.mjs), .codex/config.toml, .cursor/hooks.json, .cursor/mcp.json. A blanket
// /^\.claude\// classified a hook edit as "docs" and skipped the guard tests
// that exec it. So under .claude/, .cursor/ and .codex/ only Markdown (.md, and
// Cursor's .mdc rules) is prose, and hook/git-hook trees are never prose, even
// a README in them — when unsure, the diff selects MORE.
const NEVER_DOCS = [/^\.claude\/hooks\//, /^\.claude\/settings[^/]*\.json$/, /^\.githooks\//,
  /^\.cursor\/hooks/, /^\.codex\/hooks/, /^\.agents\/hooks/, /^\.agents\/(environment|mcp_config)\.json$/];
const AGENT_PROSE = /^\.(claude|cursor|codex|agents)\/.*\.(md|mdc)$/;
const isDocs = (f) => {
  if (NEVER_DOCS.some((re) => re.test(f))) return false;
  if (/^\.(claude|cursor|codex|agents)\//.test(f)) return AGENT_PROSE.test(f);
  return /^docs\//.test(f) || /\.md$/.test(f);
};
const isCss = (f) => /^css\//.test(f);

/* FOUR "PROSE-ONLY" OWNERS, ON PURPOSE (#7408 row 26; #7935 m7). Each answers a different question and a
 * test pins each; they disagree by design (`.codex/config.toml` and `.claude/skills/x/run.mjs` are prose to
 * pages.yml's push filter and code to the selector). Named here so a fifth copy has somewhere to look first.
 *  - isCiDocs: may CI skip the code steps for this path? Narrowest under the agent trees: only Markdown is
 *    prose there, hooks and settings never (tests/unit/change-kind.test.mjs).
 *  - isSelectorDocs: is this path "nothing to select" for select-specs? Mirrors pages.yml's paths-ignore, which
 *    workflow_call does not honour (tests/unit/select-specs.test.mjs pins the mirror); select-specs re-exports it
 *    as DOCS_ONLY and ANDs it with changeKind(), so it never widens isCiDocs.
 *  - pages-rearm.mjs `isProse` / `PROSE_GLOBS`: does pages.yml's push trigger ignore this path? It stays in
 *    pages-rearm (not imported here) because the workflows sparse-check-out that one file alone, and importing it
 *    would make pages-rearm selection infra (TRACKED); ci-pages-train.test.mjs pins it to pages.yml.
 *  - isDeployProse: may deploy.mjs skip re-verifying a lost race? NARROW: docs/ and *.md only, never tests/ or
 *    tools/, which can break a guard another session added (tests/unit/deploy-tool.test.mjs). */
export const isCiDocs = isDocs;
export const DOCS_ONLY = [/^docs\//, /\.md$/, /^\.claude\//, /^\.cursor\//];
export const isSelectorDocs = (f) => DOCS_ONLY.some((re) => re.test(f));
export const isDeployProse = (f) => /^docs\//.test(f) || /\.md$/.test(f);

/** @param {string[]} files */
export function changeKind(files) {
  const changed = files.filter(Boolean);
  if (!changed.length) return "empty";
  if (changed.every(isDocs)) return "docs";
  if (changed.every((f) => isDocs(f) || isCss(f)) && changed.some(isCss)) return "css";
  return "code";
}

// These Node entry points report PR/CI state and have no browser, build or test-runner
// consumers. Keep this list exact: tools/ci also owns Playwright setup and selection.
const REPORT_NAMES = ["ci-watch", "pr-board", "queue-depth", "session-status"];
const REPORT_PATHS = new Set(REPORT_NAMES.flatMap((name) =>
  [`tools/ci/${name}.mjs`, `tests/unit/${name}.test.mjs`]));

export function readyBrowserExempt(files) {
  return files.length > 0 && files.every((f) => REPORT_PATHS.has(f)
    || /^(?:README|AGENTS|CLAUDE|CHANGELOG)\.md$/.test(f)
    || /^docs\/.*\.md$/u.test(f));
}

/** Parse `git diff --name-status -z` into unique paths, rename/copy sources
 *  included (ledger M36). Local twin of tools/lib/changed-files.mjs
 *  parseNameStatusZ — kept here so this module does not import that helper
 *  (importing it rewrites tests/data/impact-map.json, owned by open CI PRs). */
function parseNameStatusZ(out) {
  const f = String(out || "").split("\0");
  if (f[f.length - 1] === "") f.pop();
  const paths = [];
  for (let i = 0; i < f.length;) {
    const status = f[i++];
    const two = /^[RC]/.test(status);
    const a = f[i++];
    if (a !== undefined && a !== "") paths.push(a);
    if (two) { const b = f[i++]; if (b !== undefined && b !== "") paths.push(b); }
  }
  return [...new Set(paths)];
}

/** Paths changed since `ref`, rename/copy sources included (ledger M36).
 *  `--name-only` would list only the destination of a `git mv` and mis-classify
 *  a moved circuit as docs-only. */
export function changedSince(ref, { cwd = ROOT } = {}) {
  const out = gitOut(["diff", "--name-status", "-z", "-M", ref], { cwd, trim: false });
  return parseNameStatusZ(out);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const si = argv.indexOf("--since");
  const files = si >= 0 && argv[si + 1] ? changedSince(argv[si + 1]) : argv.filter((a) => !a.startsWith("--"));
  const kind = changeKind(files);
  if (argv.includes("--github-output")) {
    const gh = process.env.GITHUB_OUTPUT;
    const line = `kind=${kind}\n`;
    if (gh) fs.appendFileSync(gh, line);
    else process.stdout.write(line);
  } else {
    console.log(kind);
  }
}
