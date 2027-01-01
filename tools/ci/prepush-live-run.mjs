#!/usr/bin/env node
/**
 * @doc Warn-only pre-push notice: a live ci.yml run this push cancels, a HOLD ALL on the Board, or a train car's branch.
 * @section runner
 *
 * A push to a ready PR cancels its in-flight ci.yml run (`cancel-in-progress`
 * on the `ci-pr-<n>` group, which is right; #6536 R1). The browser review
 * (#6557 P5) measured 21 ready runs cancelled in 2.73 days at a median
 * 209 job-min each, about 1.5k job-min/day, and D-046 found 77% of 140
 * cancelled CI wall-hours were heads replaced mid-run. Skill steward §Push
 * already says "never push while a CI run on your head is still running";
 * this prints that rule at the moment it applies. It NEVER blocks a push
 * (Bryce, #6557, 2026-11-25: "warn-only"): every outcome exits 0, and
 * a missing token, offline box or API error prints nothing.
 *
 *   node tools/ci/prepush-live-run.mjs --branch <name> --sha <remote head sha>
 *
 * .githooks/pre-push calls it once per updated branch ref that already
 * exists on the remote, with a short timeout. APEX_PREPUSH_NOTICE=0 skips it.
 *
 * Two more notices (host parity diff G2, #7854): the newest Board #1780 marker
 * comment starts `hold-all:` (no later `hold-lifted:`), the orchestrator's
 * HOLD ALL for every host; and the pushed branch's PR is a car of an open
 * `train/` PR (its ref `train/<stamp>-<car>-<car>…[-on<N>]`), whose fold a
 * push to the car voids. Both are warnings too; brief.mjs reads boardHold.
 */
import { pathToFileURL } from "node:url";
import { api, REPO } from "./github-api.mjs";
import { branchPrPath } from "./lib/gh-rows.mjs";

/** ci.yml run states that a push to the same `ci-pr-<n>` group would cancel. */
export const LIVE_STATES = ["queued", "in_progress", "waiting", "pending", "requested"];

/** The notice text for one ready PR and its runs on `sha`, or null when nothing would be cancelled. */
export function liveRunNotice({ pr, runs, sha }) {
  if (!pr || pr.draft) return null;
  const live = (runs || []).filter((r) => r && r.head_sha === sha && r.event === "pull_request" && LIVE_STATES.includes(r.status));
  if (!live.length) return null;
  const lines = live.map((r) => `  ${r.status} ${r.html_url || `run ${r.id}`}`);
  return [
    `pre-push: NOTICE — PR #${pr.number} is READY and this push cancels its ci.yml run on ${String(sha).slice(0, 9)}:`,
    ...lines,
    "  Skill steward §Push (D-046): batch the round's fixes and push once that run has finished. This is a warning; the push goes ahead.",
  ].join("\n");
}

/** The Board issue whose marker comments (`hold-all:` / `hold-lifted:`) pause every host. */
export const BOARD = 1780;
const OPTS = { timeoutS: 5, retries: [] };

/** The standing HOLD ALL marker among Board comments (oldest first), or null: the newest `hold-all:` or
 *  `hold-lifted:` comment decides. Pure. */
export function holdOf(comments) {
  const marks = (comments || []).filter((c) => /^\s*hold-(all|lifted)\s*:/i.test(c?.body || ""));
  const last = marks[marks.length - 1];
  return last && /^\s*hold-all\s*:/i.test(last.body) ? last : null;
}

/** Most Board comment pages of 100 walked newest-first for a hold marker (#16364: a two-page tail missed an older
 *  standing `hold-all:`). Past this the read is unread, never "no hold". */
export const BOARD_HOLD_PAGES = 50;

/** The Board's standing HOLD ALL: `{ hold, unread }`. Walks comment pages newest-first until a `hold-all:` /
 *  `hold-lifted:` marker, the first page, or BOARD_HOLD_PAGES. `unread` is null when the Board was read (then
 *  `hold` is the standing comment, or null for none) and names the failed GET or a truncated walk otherwise
 *  (#15019 R11: a failed read is never "no hold"). */
export function boardHoldRead({ get = api } = {}) {
  const unread = (why) => ({ hold: null, unread: why });
  const issue = get(`issues/${BOARD}`, OPTS) || {};
  if (issue.error) return unread(`issue #${BOARD}: ${issue.error}`);
  const n = issue.json?.comments;
  if (!Number.isInteger(n)) return unread(`issue #${BOARD}: no comment count`);
  if (n < 1) return { hold: null, unread: null };
  const last = Math.ceil(n / 100);
  const first = Math.max(1, last - BOARD_HOLD_PAGES + 1);
  const pageRows = (k) => { const r = get(`issues/${BOARD}/comments?per_page=100&page=${k}`, OPTS) || {}; return Array.isArray(r.json) ? r.json : `comments page ${k}: ${r.error || "no rows"}`; };
  let rows = [];
  for (let k = last; k >= first; k--) {
    const page = pageRows(k);
    if (typeof page === "string") return unread(page);
    rows = [...page, ...rows];
    if (holdMarkIn(page)) return { hold: holdOf(rows), unread: null };
  }
  if (first > 1) return unread(`comments: ${n} on #${BOARD}, read pages ${first}-${last} only`);
  return { hold: holdOf(rows), unread: null };
}
/** The standing HOLD ALL comment; null when none stands or it cannot be read (the warn-only pre-push notice). */
export const boardHold = (opts) => boardHoldRead(opts).hold;
const holdMarkIn = (rows) => rows.some((c) => /^\s*hold-(all|lifted)\s*:/i.test(c?.body || ""));

/** The pre-push lines for a standing hold comment, or null. Pure. */
export function holdNotice(hold) {
  if (!hold) return null;
  const head = String(hold.body).split("\n")[0].slice(0, 160);
  return [`pre-push: NOTICE — HOLD ALL stands on the Board (#${BOARD}): ${hold.html_url || `comment ${hold.id}`}`,
    `  ${head}`, "  Push nothing until a `hold-lifted:` marker. This is a warning; the push goes ahead."].join("\n");
}

/** The car PR numbers a `train/` ref names (`train/<stamp>-<n>-<n>…`, an `-on<N>` stack suffix is not a car). Pure. */
export const trainCars = (ref) => (/^train\//.test(ref || "") ? ref.slice(6).split("-").slice(1).filter((x) => /^\d+$/.test(x)).map(Number) : []);

/** The notice when `pr` is a car of an open train PR among `pulls`, else null. Pure. */
export function trainNotice({ pr, pulls }) {
  if (!pr) return null;
  const t = (pulls || []).find((p) => trainCars(p?.head?.ref).includes(pr.number));
  return t ? [`pre-push: NOTICE — PR #${pr.number} is a car of open train #${t.number} (${t.head.ref}):`,
    "  a push to a car voids its fold; wait for the train to land or fail. This is a warning; the push goes ahead."].join("\n") : null;
}

/** Look the PR and its runs up; any API failure answers null (never a reason to block or print). */
export function lookup(branch, sha, { get = api } = {}) {
  const owner = REPO.split("/")[0];
  const prs = get(branchPrPath(branch, { owner, perPage: 5, order: "state", encodeHead: "pair" }), OPTS);
  const pr = Array.isArray(prs.json) ? prs.json[0] : null;
  if (!pr || pr.draft) return null;
  const runs = get(`actions/workflows/ci.yml/runs?head_sha=${encodeURIComponent(sha)}&per_page=20`, OPTS);
  const live = runs.json && Array.isArray(runs.json.workflow_runs) ? liveRunNotice({ pr, runs: runs.json.workflow_runs, sha }) : null;
  const open = get("pulls?state=open&per_page=100", OPTS);
  const train = Array.isArray(open.json) ? trainNotice({ pr, pulls: open.json }) : null;
  return [live, train].filter(Boolean).join("\n") || null;
}

function main(argv) {
  if (process.env.APEX_PREPUSH_NOTICE === "0" || process.env.GITHUB_ACTIONS === "true") return;
  const val = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const branch = val("--branch"), sha = val("--sha");
  if (!branch || !/^[0-9a-f]{40}$/.test(sha || "")) return;
  for (const read of [() => holdNotice(boardHold()), () => lookup(branch, sha)]) {
    let notice = null;
    try { notice = read(); } catch { /* warn-only */ }
    if (notice) console.error(notice);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  try { main(process.argv.slice(2)); } catch { /* warn-only: never fail a push */ }
  process.exitCode = 0;
}
