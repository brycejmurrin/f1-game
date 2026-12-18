#!/usr/bin/env node
/**
 * @doc Land PRs whose sync voided config-ok: carry (tip merges only, own config change unmoved) or re-read.
 * @section runner
 * @skill dispatcher
 *
 * The costliest stall of 2026-12-08 (#9444 orchestration-stall row 1, 489 min; #9446 merge-system-stall
 * row 3, 4,043 car-min): a `land` PR's sync (sync-pr.mjs, run by a CONTINUE-PR worker; land.yml never syncs) merges the
 * deploy tip, the tip had edited the PR's own config file in or next to its hunks (or the merge conflicted there), so
 * merge-gate configPushState sees a different own config diff and reads `after`: `config=FAIL`. The worker ends at
 * UNOWNED and nobody owns the re-tap. This names every such PR and what it needs. GET only; it never writes.
 *
 *   #<n> carry routine|protected <head8>   every first-parent commit since the tapped head is a merge of the deploy
 *                                          branch or an own commit that touches plain paths only (no CONFIG_PATH:
 *                                          #12051 fix 2, the #12043 push of three test files), and the PR's own
 *                                          config change (the +/- lines of compare/<tip>...<ref> per config path,
 *                                          context and line numbers left out) is the same at both heads. routine: the
 *                                          orchestrator may re-add config-ok; protected (a PROTECTED_CONFIG_PATH in
 *                                          the diff): Bryce's own tap.
 *   #<n> re-read <paths>[ protected]       a config path's own change moved, an own commit since the tap touched a
 *                                          config path, or the history is unreadable: someone reads the diff before
 *                                          any re-tap.
 *
 * The tapped head is merge-gate's: the head of the newest ci.yml pull_request run created before the newest
 * `config-ok` labeled event. A PR is a candidate when its head's newest `gate` refuses `config` and it carried a
 * `config-ok` at some time (a PR that never had one waits on its first tap, CONFIG-WAIT in land-stall).
 *
 *   node tools/ci/config-carry.mjs          # one line per PR, then `= config-carry none|<k> due (…)`
 *   node tools/ci/config-carry.mjs --json   # { rows, requests }
 *   node tools/ci/config-carry.mjs --pr <n> --state   # one PR, one line (#13552 K6), any PR state:
 *     config: own-lines-changed=yes|no · config-ok=carried|needs-tap|not-needed · next: <cmd>
 *     `carried` = the newest tap still covers the PR's own config lines (judge's carry, or a tap on this head);
 *     `needs-tap` = never tapped, or the own lines moved since the tap (judge's re-read). Exit 0, 2 or 3.
 *
 * Exit: 0 none due, 1 something due, 2 bad args, 3 no token / API error.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEPLOY, REPO } from "./github-api.mjs";
import { isConfigPath, isProtectedConfigPath, filePaths, listAll, CONFIG_LABEL, COMPARE_FILE_CAP } from "./merge-gate.mjs";
import { refusedRows } from "./lib/merge-status.mjs";
import { createSnapshot } from "../lib/pr-snapshot.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";

const at = (iso) => Date.parse(iso || "") || 0;
const low = (s) => String(s || "").toLowerCase();
const short = (s) => low(s).slice(0, 8);
const names = (pr) => (pr?.labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);

/** The newest `gate` commit status in a statuses page. Pure. */
export const newestGate = (statuses) => (Array.isArray(statuses) ? statuses : []).filter((s) => s?.context === "gate")
  .sort((a, b) => at(b.created_at) - at(a.created_at))[0] || null;

/** Does the head's newest `gate` refuse on `config`? Pure. */
export const gateVoidsConfig = (statuses) => {
  const g = newestGate(statuses);
  return !!g && g.state === "failure" && refusedRows(g.description).includes("config");
};

/** The newest `config-ok` labeled event's time, or null when the PR never carried it. Pure. */
export function lastTapAt(events) {
  const tap = (events || []).filter((e) => e?.event === "labeled" && e?.label?.name === CONFIG_LABEL)
    .sort((a, b) => at(b.created_at) - at(a.created_at))[0];
  return tap?.created_at || null;
}

/**
 * The head the tap covered, as merge-gate configPushState reads it: the head of the newest ci.yml pull_request run of
 * PR `pr` created before `labelAt`. → { covered: true } when a run on `head` itself predates the tap (nothing to
 * carry), { from } or { error }. Pure.
 */
export function tappedHead({ runs, pr, head, labelAt }) {
  const L = at(labelAt);
  if (!L) return { error: "no config-ok label time" };
  const mine = (runs || []).filter((w) => (w?.pull_requests || []).some((p) => Number(p?.number) === Number(pr)) && at(w.created_at));
  if (mine.some((w) => low(w.head_sha) === low(head) && at(w.created_at) < L)) return { covered: true };
  const before = mine.filter((w) => at(w.created_at) < L).sort((a, b) => at(b.created_at) - at(a.created_at))[0];
  if (!before) return { error: `no ci.yml run of PR #${pr} predates the tap at ${labelAt}` };
  return low(before.head_sha) === low(head) ? { covered: true } : { from: low(before.head_sha) };
}

/**
 * The first-parent commits from `head` back to (not including) `from`, from the PR's commit list (pulls/<n>/commits:
 * only commits the deploy branch lacks). Each row: { sha, tipMerge } where tipMerge = two parents and the second is
 * not one of the PR's own commits, so it is already on the deploy branch. → { chain } or { error }. Pure.
 */
export function chainSince({ commits, from, head }) {
  const by = new Map((commits || []).map((c) => [low(c?.sha), c]));
  const chain = [];
  let cur = low(head);
  for (let i = 0; i <= by.size; i++) {
    if (cur === low(from)) return { chain };
    const c = by.get(cur);
    if (!c) return { error: `the tapped head ${short(from)} is not on ${short(head)}'s first-parent line` };
    const parents = (c.parents || []).map((p) => low(p?.sha));
    chain.push({ sha: cur, tipMerge: parents.length === 2 && !by.has(parents[1]) });
    cur = parents[0];
  }
  return { error: "first-parent walk did not end" };
}

/** One compare file's own change with context, line numbers and blobs left out: status, names and the sorted +/-
 *  lines. null when a changed file shows no patch (too large: cannot be compared). Pure. */
export function intentKey(f) {
  const patch = typeof f?.patch === "string" ? f.patch : (Number(f?.changes) === 0 ? "" : null);
  if (patch == null) return null;
  const lines = patch.split("\n").filter((l) => (l[0] === "+" || l[0] === "-") && !/^(\+\+\+|---) /.test(l)).sort();
  return JSON.stringify([f.filename, f.previous_filename || "", f.status || "", lines]);
}

/** The PR's own config-path changes in a compare (`files`): { keys: Map(path → intentKey), protected: [paths] } or
 *  { error } (a list at the API cap, or a config file with no patch). Pure. */
export function ownIntent(files) {
  if (!Array.isArray(files)) return { error: "compare lists no files" };
  if (files.length >= COMPARE_FILE_CAP) return { error: `compare lists ${files.length} files (the API stops at ${COMPARE_FILE_CAP})` };
  const keys = new Map();
  const prot = new Set();
  for (const f of files) {
    const ps = filePaths([f]);
    if (!ps.some(isConfigPath)) continue;
    for (const p of ps) if (isProtectedConfigPath(p)) prot.add(p);
    const k = intentKey(f);
    if (k == null) return { error: `${f.filename} shows no patch` };
    keys.set(f.filename, k);
  }
  return { keys, protected: [...prot].sort() };
}

/** The most own commits since the tap that judge() reads one by one (commits/<sha>); more is a re-read. */
export const OWN_COMMIT_CAP = 10;

/** The paths the own commits since the tap touched, from their commits/<sha> rows: { paths } or { error } (a row
 *  missing, unreadable or listing files at the API cap). Pure. */
export function ownDelta(rows) {
  const paths = new Set();
  for (const r of rows || []) {
    if (r?.error) return { error: r.error };
    const files = r?.json?.files;
    if (!Array.isArray(files)) return { error: `commit ${short(r?.json?.sha)} lists no files` };
    if (files.length >= COMPARE_FILE_CAP) return { error: `commit ${short(r?.json?.sha)} lists ${files.length} files (the API stops at ${COMPARE_FILE_CAP})` };
    for (const p of filePaths(files)) paths.add(p);
  }
  return { paths: [...paths].sort() };
}

/**
 * The decision for one PR. `was` / `now` are ownIntent at the tapped head and at the head; `chain` is chainSince's;
 * `delta` is ownDelta over the own (non-tip-merge) commits in the chain.
 * → { pr, head, from, verdict: "carry"|"re-read", cls: "routine"|"protected", paths, why }. Pure.
 */
export function decide({ pr, head, from = null, chain = null, was = null, now = null, delta = null, error = null }) {
  const cls = now?.protected?.length || was?.protected?.length ? "protected" : "routine";
  const base = { pr: Number(pr), head: low(head), from: from ? low(from) : null, cls };
  const err = error || chain?.error || was?.error || now?.error;
  if (err) return { ...base, verdict: "re-read", paths: [], why: err };
  const own = chain.chain.filter((c) => !c.tipMerge).map((c) => short(c.sha));
  const all = [...new Set([...was.keys.keys(), ...now.keys.keys()])].sort();
  const moved = all.filter((p) => was.keys.get(p) !== now.keys.get(p));
  if (moved.length) return { ...base, verdict: "re-read", paths: moved, why: `own config change moved since ${short(from)}` };
  if (own.length) {
    if (!delta || delta.error) return { ...base, verdict: "re-read", paths: [], why: `own commit(s) since the tap: ${own.join(" ")}${delta?.error ? ` (${delta.error})` : ""}` };
    const cfg = delta.paths.filter(isConfigPath);
    if (cfg.length) return { ...base, verdict: "re-read", paths: cfg, why: `own commit(s) since ${short(from)} touch config path(s)` };
    return { ...base, verdict: "carry", paths: all, why: `${own.length} own commit(s) since ${short(from)} touch plain paths only (${delta.paths.length}); own config change unchanged (${all.length} path(s))` };
  }
  return { ...base, verdict: "carry", paths: all, why: `${chain.chain.length} tip merge(s) since ${short(from)}; own config change unchanged (${all.length} path(s))` };
}

/** The line for a decision. Pure. */
export function lineFor(d) {
  if (d.verdict === "carry") return `#${d.pr} carry ${d.cls} ${short(d.head)}`;
  const list = d.paths.length ? d.paths.slice(0, 4).join(", ") + (d.paths.length > 4 ? ", …" : "") : `(${d.why})`;
  return `#${d.pr} re-read ${list}${d.cls === "protected" ? " protected" : ""}`;
}

/** The footer. Pure. */
export function footer(rows) {
  if (!rows.length) return "= config-carry none";
  const n = (v, c) => rows.filter((r) => r.verdict === v && (!c || r.cls === c)).length;
  return `= config-carry ${rows.length} due (${n("carry", "routine")} carry routine, ${n("carry", "protected")} carry protected, ${n("re-read")} re-read)`;
}

/** Is this open PR a candidate (land, ready, no hold, its gate refusing config)? Pure. */
export const candidate = (pr, statuses) => !pr?.draft && names(pr).includes("land") && !names(pr).includes("hold") && gateVoidsConfig(statuses);

/**
 * Decide one candidate PR (GET only through `get`, a snapshot's get). → a decide() row, or null when the PR never
 * carried config-ok or the tap covers its head.
 */
export function judge(pr, get, base = DEPLOY) {
  const n = pr.number, head = low(pr.head?.sha), ref = pr.head?.ref || "";
  const ev = listAll(`issues/${n}/events`, get, (j) => j, 10);
  if (ev.error) return decide({ pr: n, head, error: `events: ${ev.error}` });
  const labelAt = lastTapAt(ev.rows);
  if (!labelAt) return null;
  const runs = listAll(`actions/workflows/ci.yml/runs?event=pull_request&branch=${encodeURIComponent(ref)}`, get, (j) => j?.workflow_runs, 5);
  if (runs.error) return decide({ pr: n, head, error: `ci.yml runs: ${runs.error}` });
  const t = tappedHead({ runs: runs.rows, pr: n, head, labelAt });
  if (t.covered) return null;
  if (t.error) return decide({ pr: n, head, error: t.error });
  const commits = listAll(`pulls/${n}/commits`, get, (j) => j, 3);
  if (commits.error) return decide({ pr: n, head, from: t.from, error: `commits: ${commits.error}` });
  const cmp = (sha) => { const r = get(`compare/${encodeURIComponent(base)}...${sha}`); return r.error ? { error: `compare ${short(sha)}: ${r.error}` } : ownIntent(r.json?.files); };
  const chain = chainSince({ commits: commits.rows, from: t.from, head });
  const own = (chain.chain || []).filter((c) => !c.tipMerge);
  const delta = !own.length ? null : own.length > OWN_COMMIT_CAP
    ? { error: `${own.length} own commits since the tap (cap ${OWN_COMMIT_CAP})` }
    : ownDelta(own.map((c) => get(`commits/${c.sha}`)));
  return decide({ pr: n, head, from: t.from, chain, was: cmp(t.from), now: cmp(head), delta });
}

/** The `next:` command for one PR's config state. Pure. */
export function stateNext({ pr, ok, cls = "routine", paths = [], labeled = false, voided = false }) {
  const who = cls === "protected" ? "Bryce taps" : "orchestrator taps";
  const lbl = `repos/${REPO}/issues/${pr}/labels`;
  if (ok === "not-needed") return "none";
  if (ok === "carried") {
    if (labeled && !voided) return "none";
    if (cls === "protected") return `Bryce re-taps ${CONFIG_LABEL} (protected)`;
    // A re-tap of a label still on the PR needs a remove first, and bash-guard refuses any agent removing config-ok.
    if (labeled) return `ask Bryce to re-tap ${CONFIG_LABEL} (it is still on the PR; an agent may not remove it)`;
    return `orchestrator re-adds: gh api -X POST ${lbl} -f "labels[]=${CONFIG_LABEL}"`;
  }
  const list = paths.length ? ` (${paths.slice(0, 4).join(", ")}${paths.length > 4 ? ", …" : ""})` : "";
  return `read gh api repos/${REPO}/pulls/${pr}/files${list}, then ${who} ${CONFIG_LABEL}`;
}

/** The --state line. Pure. */
export const stateLine = (s) => `config: own-lines-changed=${s.changed} · config-ok=${s.ok} · next: ${stateNext(s)}`;

/**
 * One PR's config state (GET only through `get`), whatever its labels or gate: { pr, changed, ok, cls, paths,
 * labeled, voided } or { error }.
 */
export function stateOf(pr, get, base = DEPLOY) {
  const n = pr.number, head = low(pr.head?.sha);
  const labeled = names(pr).includes(CONFIG_LABEL);
  const st = get(statusPath(head));
  if (st.error) return { error: `statuses: ${st.error}` };
  const voided = gateVoidsConfig(st.json);
  const ev = listAll(`issues/${n}/events`, get, (j) => j, 10);
  if (ev.error) return { error: `events: ${ev.error}` };
  const row = { pr: n, labeled, voided };
  const cmp = get(`compare/${encodeURIComponent(base)}...${head}`);
  if (cmp.error) return { error: `compare ${short(head)}: ${cmp.error}` };
  const now = ownIntent(cmp.json?.files);
  const cls = now.protected?.length ? "protected" : "routine";
  if (!now.error && !now.keys.size) return { ...row, changed: "no", ok: "not-needed", cls, paths: [] };
  if (!lastTapAt(ev.rows)) return { ...row, changed: "yes", ok: "needs-tap", cls, paths: now.keys ? [...now.keys.keys()].sort() : [] };
  const d = judge(pr, get, base);
  if (!d) return { ...row, changed: "no", ok: "carried", cls, paths: [...now.keys.keys()].sort() };
  return { ...row, changed: d.verdict === "carry" ? "no" : "yes", ok: d.verdict === "carry" ? "carried" : "needs-tap", cls: d.cls, paths: d.paths };
}

/** Statuses path for a head. */
export const statusPath = (sha) => `commits/${sha}/statuses?per_page=100`;

/** Gather and decide every candidate (GET only). `request` / `snapshot` injectable for tests. */
export function measure(opts = {}) {
  const snap = opts.snapshot || createSnapshot({ request: opts.request, run: opts.run, env: opts.env, gh: opts.gh });
  const list = snap.openPrs();
  if (list.error) return { ok: false, error: list.error };
  const landing = (list.json || []).filter((p) => !p.draft && names(p).includes("land"));
  snap.prefetch(landing.map((p) => statusPath(p.head?.sha)));
  const rows = [];
  for (const p of landing.sort((a, b) => a.number - b.number)) {
    const st = snap.get(statusPath(p.head?.sha));
    if (st.error) return { ok: false, error: `PR #${p.number} statuses: ${st.error}` };
    if (!candidate(p, st.json)) continue;
    const d = judge(p, snap.get);
    if (d) rows.push(d);
  }
  snap.save();
  return { ok: true, rows, requests: snap.stats() };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  exitIfHelp(argv, `usage: node tools/ci/config-carry.mjs [--json] | --pr <n> --state

One line per open \`land\` PR whose gate refuses config after it once carried ${CONFIG_LABEL}:
  #<n> carry routine|protected <head8>   only deploy-tip merges or plain-path own commits since the tap; own config change unchanged
  #<n> re-read <paths>[ protected]       a config path's own change moved, an own commit touched a config path, or unreadable history
then \`= config-carry none|<k> due (…)\`. Read-only (GET). Exit 0 none, 1 due, 2 bad args, 3 API/token.

--pr <n> --state: one PR, any state, one line:
  config: own-lines-changed=yes|no · config-ok=carried|needs-tap|not-needed · next: <cmd>
Exit 0, 2 bad args, 3 API/token.`);
  const i = argv.indexOf("--pr");
  const prArg = i >= 0 ? argv[i + 1] : null;
  const bad = argv.find((a, k) => !["--json", "--state", "--pr"].includes(a) && !(i >= 0 && k === i + 1));
  if (bad) { console.error(`config-carry: unknown arg: ${bad}`); process.exit(2); }
  if (argv.includes("--state") !== (i >= 0) || (i >= 0 && !/^\d+$/.test(prArg || ""))) {
    console.error("config-carry: --state takes --pr <n> (and --pr only goes with --state)"); process.exit(2);
  }
  if (i >= 0) {
    const snap = createSnapshot({});
    const p = snap.get(`pulls/${prArg}`);
    if (p.error) { console.error(`config-carry: pulls/${prArg}: ${p.error}`); process.exit(3); }
    const s = stateOf(p.json, snap.get);
    snap.save();
    if (s.error) { console.error(`config-carry: #${prArg} ${s.error}`); process.exit(3); }
    console.log(argv.includes("--json") ? JSON.stringify({ ...s, line: stateLine(s) }, null, 2) : stateLine(s));
    process.exit(0);
  }
  const v = measure();
  if (!v.ok) { console.error(`config-carry: ${v.error}`); process.exit(3); }
  if (argv.includes("--json")) console.log(JSON.stringify({ rows: v.rows, requests: v.requests }, null, 2));
  else console.log([...v.rows.map(lineFor), footer(v.rows)].join("\n"));
  process.exit(v.rows.length ? 1 : 0);
}
