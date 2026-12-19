// gh-rows.mjs — the GitHub REST row helpers the CI tools share: label names, paginated lists, closing keywords, a
// batch issue's members, the steward adoption line, and the branch-PR list path. Moved out of the retired
// dispatch.mjs (#6536), whose Action (.github/workflows/dispatch.yml) was deleted; workers are launched by the
// orchestrator session now.
// @doc Shared GitHub row helpers: labelsOf, getAll, closingIssues, batchMembers, branchPrPath, ADOPT_RE, RELEASE_RE.
// @section runner
// @skill steward
//
// Readers: tools/ci/ready-sweep.mjs, tools/ci/issue-labels.mjs, tools/ci/pr-board.mjs, and the branch-PR lookups
// (needs-sync, open-pr, prepush-live-run, queue-depth, remote-group, session-status, deploy).
// pr-snapshot keeps its own copy: tools/lib cannot import this file (tools-lib-layering).
// Every function is pure except getAll, which takes the GitHub client (tools/ci/github-api.mjs `api`) as an argument.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { REPO } from "../github-api.mjs";

/** The stuck-run deny-list: Actions runs whose cancel answers 409 and that never leave `queued` (#13805). */
export const STUCK_RUNS_FILE = fileURLToPath(new URL("../../../tests/data/stuck-runs.json", import.meta.url));
let stuckCache = null;
/** The listed run ids as a Set of numbers. A missing or unreadable file lists none (the tools then count every run). */
export function stuckRunIds(file = STUCK_RUNS_FILE) {
  if (file === STUCK_RUNS_FILE && stuckCache) return stuckCache;
  let ids = new Set();
  try {
    const rows = JSON.parse(fs.readFileSync(file, "utf8"))?.runs;
    if (Array.isArray(rows)) ids = new Set(rows.map((r) => Number(r?.id)).filter((n) => Number.isSafeInteger(n) && n > 0));
  } catch { /* no list: skip nothing */ }
  if (file === STUCK_RUNS_FILE) stuckCache = ids;
  return ids;
}
/** `runs` without the deny-listed ones (rows are workflow runs `{id}`; a non-array passes through). Pure given `ids`. */
export function dropStuckRuns(runs, ids = stuckRunIds()) {
  return Array.isArray(runs) && ids.size ? runs.filter((r) => !ids.has(Number(r?.id))) : runs;
}

/** Rows per list page; a page shorter than this is the last one (GitHub REST pagination). */
export const PAGE_SIZE = 100;
/** The label names of an issue or PR, whether its labels are strings or {name} objects. Pure. */
export const labelsOf = (x) => (x?.labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);
/** An adoption comment (skill steward §Lane 3): `adopts PR #<n> — <host>:<session>`. */
export const ADOPT_RE = /^adopts PR #(\d+) — (\S+)/m;
/** A hand-back comment (skill steward §Lane 3): `releases PR #<n> …` at the start of a line. */
export const RELEASE_RE = /^releases PR #(\d+)\b/m;

/** Blank every non-newline character of a match, so line numbers survive the strip. */
const blank = (m) => m.replace(/[^\n]/g, "");
/** A body's prose, one entry per source line (line i of the body is entry i): HTML comments, fenced and indented code
 *  blocks and inline code spans are blanked, as GitHub ignores closing keywords there. closingIssues and
 *  closing-refs.mjs read this one stripper (#10729 C2). Pure. */
export function proseLines(body) {
  let fence = null, paragraph = false, listIndent = 0;
  const prose = String(body || "").replace(/<!--[\s\S]*?-->/g, blank).split(/\r?\n/).map((line) => {
    if (fence) {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
      paragraph = false;
      return "";
    }
    const open = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (open && (open[1][0] !== "`" || !open[2].includes("`"))) { fence = open[1]; paragraph = false; return ""; }
    if (!line.trim()) { paragraph = false; return ""; }
    const expanded = line.replace(/^\t+/, (tabs) => "    ".repeat(tabs.length));
    const indent = expanded.match(/^ */)[0].length;
    if (indent < listIndent) listIndent = 0;
    const item = expanded.match(/^ {0,3}(?:[-+*]|\d+[.)])[ \t]+/);
    if (item) listIndent = item[0].length;
    // Indented code cannot interrupt prose. List continuation indentation belongs to the list, not its code.
    if (!paragraph && !item && indent >= listIndent + 4) return "";
    paragraph = !/^ {0,3}(?:#{1,6}\s|(?:[-*_]\s*){3,}$)/.test(line);
    return line;
  }).join("\n");
  return prose.replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, blank).split("\n");
}

/** Closing declarations in prose for this repository; comments and code examples do not reserve work.
 * Syntax: https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue */
export function closingIssues(body, repo = REPO) { return issueRefs(body, repo, CLOSE_KW); }
/** The issues a PR body names: its closing keywords plus `Refs #n` (open-pr writes `Refs` for a batch member, so a
 *  member's PR links its issue without closing it; ready-sweep counts both as taken, #10649 1). Pure. */
export function linkedIssues(body, repo = REPO) { return issueRefs(body, repo, `${CLOSE_KW}|refs?`); }
const CLOSE_KW = "close[sd]?|fix(?:e[sd])?|resolve[sd]?";
function issueRefs(body, repo, keywords) {
  const text = proseLines(body).join("\n")
    .replace(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)\b/gi, "$1#$2");
  const ids = new Set();
  // `GH-N` is GitHub's repo-local form; closing-refs.mjs reads the same three forms (#7877 R10).
  for (const m of text.matchAll(new RegExp(String.raw`\b(?:${keywords})(?:\s*:\s*|\s+)(?:(?:([\w.-]+\/[\w.-]+))?#(\d+)|GH-(\d+))\b`, "gi"))) {
    if (m[1] && m[1].toLowerCase() !== repo.toLowerCase()) continue;
    const n = Number(m[2] || m[3]);
    if (Number.isSafeInteger(n) && n > 0) ids.add(n);
  }
  return [...ids];
}

const sectionOf = (body, name) => {
  const out = []; let on = false;
  for (const line of String(body || "").replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    if (/^##\s/.test(line)) on = line.replace(/^##\s+/, "").trim().toLowerCase() === name;
    else if (on) out.push(line);
  }
  return out;
};
/** A batch issue's members: the first `#n` of each top-level bullet under "## Members" (issue-batching's body). Pure. */
export function batchMembers(body) {
  return [...new Set(sectionOf(body, "members").map((l) => /^[-*]\s+#(\d{1,6})\b/.exec(l)?.[1]).filter(Boolean).map(Number))];
}
const get = (api, p) => { const r = api(p); if (r.error) throw new Error(`${p}: ${r.error}`); return r.json; };
/**
 * The `pulls?…head=<owner>:<branch>…` list path (`GET /repos/{owner}/{repo}/pulls`).
 * `order: "head"` emits `head` then `state` then `per_page` (needs-sync, queue-depth; pr-snapshot's own copy matches).
 * `order: "state"` emits `state` then `head`, then `base` when given, then `per_page` (open-pr, prepush-live-run,
 * remote-group, session-status, deploy). Omit `perPage` or `base` and that key is absent.
 * `encodeHead: "pair"` percent-encodes `owner:branch` together (open-pr, prepush-live-run, remote-group,
 * session-status); the default encodes the branch only, so the colon stays literal. Pure.
 * https://docs.github.com/en/rest/pulls/pulls#list-pull-requests
 * @param {string} branch
 * @param {{ owner?: string, state?: string, perPage?: number, base?: string, order?: "head"|"state", encodeHead?: "branch"|"pair" }} [opts]
 */
export function branchPrPath(branch, {
  owner = "brycejmurrin",
  state = "open",
  perPage,
  base,
  order = "head",
  encodeHead = "branch",
} = {}) {
  if (order !== "head" && order !== "state") throw new Error(`branchPrPath: order ${order}`);
  if (encodeHead !== "branch" && encodeHead !== "pair") throw new Error(`branchPrPath: encodeHead ${encodeHead}`);
  if (base != null && order !== "state") throw new Error("branchPrPath: base follows a state-first head");
  const head = encodeHead === "pair"
    ? encodeURIComponent(`${owner}:${branch}`)
    : `${owner}:${encodeURIComponent(branch)}`;
  const parts = order === "state"
    ? [["state", encodeURIComponent(state)], ["head", head]]
    : [["head", head], ["state", encodeURIComponent(state)]];
  if (base != null) parts.push(["base", encodeURIComponent(base)]);
  if (perPage != null) parts.push(["per_page", String(perPage)]);
  return `pulls?${parts.map(([k, v]) => `${k}=${v}`).join("&")}`;
}

/** Every row of a list endpoint: `per_page=100&page=N` until a short page (one page silently dropped the Board once the
 *  repo passed 100 open issues). `pick` maps a page body to its rows (check-runs wrap theirs). Throws when page
 *  `maxPages` is still full: a capped list is never returned as if complete (#10729 C3).
 *  https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api */
export function getAll(api, p, { pick = (j) => j, maxPages = 50 } = {}) {
  const out = [];
  for (let page = 1; page <= maxPages; page++) {
    const picked = pick(get(api, `${p}${p.includes("?") ? "&" : "?"}per_page=${PAGE_SIZE}&page=${page}`));
    const rows = Array.isArray(picked) ? picked : [];
    out.push(...rows);
    if (rows.length < PAGE_SIZE) return out;
  }
  throw new Error(`${p}: truncated at ${maxPages} full pages (${out.length} rows); more remain`);
}
