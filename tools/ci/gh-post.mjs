#!/usr/bin/env node
// gh-post.mjs — post one issue/PR comment in ONE call, the standard footer appended once (#8053 R2); also create an
// issue (--new-issue) or post a directory of comments in order (--each), #9588 m1; or replace an issue body (--edit-body).
// @doc Posts an issue/PR comment, new issues (--new-issue, --batch rows) or one comment per <n>.md (--each), footer once.
// @section runner
// @skill steward
//
//   node tools/ci/gh-post.mjs --pr <n> --body-file <file> [--dry-run]
//   printf '%s\n' 'Plan note …' | node tools/ci/gh-post.mjs --issue 123
//   node tools/ci/gh-post.mjs --new-issue --title "<t>" --body-file <file> [--label a]... [--dry-run]
//   node tools/ci/gh-post.mjs --each <dir> [--dry-run]
//   node tools/ci/gh-post.mjs --edit-body --issue <n> --body-file <abs path> [--dry-run]
//   node tools/ci/gh-post.mjs --batch <rows.json> [--dry-run]   N new issues: [{title, bodyFile, labels}], #13553 I2
//   --new-issue and --batch take --batch-override <N>: Bryce's counted "up to N batches" past the intake pause
//   any mode takes --footer <claude|cursor|codex|grok>: the host named in the footer (default claude, #10801)
//
// Replaces the two-call post (a body-file Write, then `gh api … -F body=@file`). It writes through github-api.mjs,
// which bash-guard.py never sees, so it refuses what the guard refuses (lib/write-guard.mjs): a body starting
// `decision:`, and a new issue carrying a label only Bryce or the orchestrator adds (github_rules.py
// create_labels_refusal). An empty body is refused. --new-issue resolves --body-file itself (cwd, then the repo
// root), creates the issue, then adds every --label in ONE POST for that issue (#9594, Bryce's N5) and prints the
// number. --each posts `<dir>/<n>.md` on issue n in ascending n, stops at the first failure and lists what it did
// not post; it and a plain post resolve their path the same way (#13115). A new issue labelled `ready` must pass
// `brief.mjs spec`'s refusal check (specFromIssue: a `Files (OWNED):` line naming a backticked path) before it is posted (#10552: 4 issues reached launch without one). --edit-body
// replaces issue n's body in ONE PATCH (#11896 S2: 25 hunters hit bash-guard on a `D=… && cat > $D/x.md … -F body=@`
// chain; Write the body to an absolute path, then this one call). A lease comment has ONE route each (retro B2 row 9,
// #13152): a hand-written `claims #n — …` is refused toward claim.mjs and `adopts PR #n — …` toward gh-body.mjs --adopt,
// which run the checks a hand comment skips (routeRefusal). --batch files N issues from a JSON array of
// {title, bodyFile, labels} rows (bodyFile relative to the rows file, then as --body-file): every row passes the
// --new-issue refusals before the first write, then one create (plus one label POST) per row in order; it stops at the
// first failure, prints each `created #<n>`, lists the rows not filed and writes them to `<rows>.left.json`, the file
// a re-run takes (#15023 R41; a create with no clear refusal is "may exist", R45) (Retro I2: a hunter looped
// --new-issue 31 times). A new issue labelled `batch` (--new-issue or a --batch row) reads the live open-`batch` count before EACH
// create (#15015 m1: the D-059 pause was checked only at launch, so 15 hunters launched under 30 took the count from 8
// to 49): 30 or more open refuses that row and the rest (exit 1, park them in the staging issue), an unread count
// files nothing more (exit 3). --batch-override <N> is Bryce's counted word: this call may file N `batch` issues at or
// past the pause; the count is still read. A groomer's split of an oversize batch takes the same gate, no exemption.
// --dry-run reads nothing. Exit: 0 posted (or --dry-run printed), 1 refused / usage, 3 API error.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REPO, api as githubApi } from "./github-api.mjs";
import { FOOTER_HOSTS, OWNER_ONLY_LABELS, bodyRefusal, footerFor, parseArgs, withFooter } from "./lib/write-guard.mjs";
import { ORCH_ADD_LABELS } from "./issue-labels.mjs";
import { INTAKE_PAUSE_AT, openBatchCount, specFromIssue } from "./lib/brief-from-issue.mjs";
import { ADOPT_RE } from "./lib/gh-rows.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const USAGE = `usage: node tools/ci/gh-post.mjs (--issue <n> | --pr <n>) [--body-file <file>] [--dry-run]
       node tools/ci/gh-post.mjs --new-issue --title "<t>" --body-file <file> [--label <name>]... [--dry-run]
       node tools/ci/gh-post.mjs --each <dir> [--dry-run]
       node tools/ci/gh-post.mjs --edit-body --issue <n> --body-file <file> [--dry-run]
       node tools/ci/gh-post.mjs --batch <rows.json> [--batch-override <N>] [--dry-run]
  Posts one comment (body from --body-file, else stdin), appends the standard footer once, prints the comment URL.
  --new-issue creates an issue (footer once), adds its labels in one POST, prints "created #<n> <url>".
  --each posts <dir>/<n>.md as a comment on issue n, ascending n, one call per file; stops at the first failure.
  --batch files one issue per row of [{"title","bodyFile","labels":[…]}], all refusals checked first; stops at the first failure
    and writes the rows left to <rows>.left.json (re-run that file, never the first one).
  A new issue labelled batch reads the open batch count before each create: ${INTAKE_PAUSE_AT}+ open refuses (exit 1: park the rows
  in the staging issue), unread fails closed (exit 3). --batch-override <N>: Bryce's "up to N batches", N filed past the pause.
  --edit-body replaces issue n's body (footer once) in ONE PATCH to /issues/<n>; prints the issue URL.
  --footer <claude|cursor|codex|grok> names that host in the footer (default claude); a body with any host's footer gets none.`;

const readStdin = () => { try { return fs.readFileSync(0, "utf8"); } catch { return ""; } };
const errText = (r) => `${r.error}${r.message ? `: ${r.message}` : ""}`;

/** A --body-file path as written, else under the repo root (a session's cwd is not always the root). */
export function resolveBodyPath(p, { root = ROOT, exists = fs.existsSync } = {}) {
  const here = path.resolve(p);
  if (exists(here) || path.isAbsolute(p)) return here;
  const atRoot = path.resolve(root, p);
  return exists(atRoot) ? atRoot : here;
}

/** Why a new issue may not carry these labels, else null (github_rules.py create_labels_refusal, non-orchestrator). */
export function createLabelsRefusal(names) {
  const bad = [...new Set(names.map((x) => String(x).trim().toLowerCase()))].filter((x) => OWNER_ONLY_LABELS.has(x) || ORCH_ADD_LABELS.has(x)).sort();
  return bad.length ? `refused: creating an issue that carries ${bad.join(", ")} reads as Bryce's own click; create it without, then ask (needs-decision plus one comment).` : null;
}

/** Why a lease comment must take its own tool, else null: claims → claim.mjs, adopts → gh-body --adopt. Pure. */
export function routeRefusal(body) {
  const adopt = ADOPT_RE.exec(String(body || ""));
  if (adopt) return `refused: an adopts comment has one route, which checks the lease first: node tools/ci/gh-body.mjs --adopt --pr ${adopt[1]} --lease 4h`;
  const claim = /^claims #(\d+) — /m.exec(String(body || ""));
  if (claim) return `refused: a claims comment has one route, which checks for a live claim or open PR and adds the label: node tools/ci/claim.mjs ${claim[1]}`;
  return null;
}

/** Why a `ready` issue body would be refused at launch (`brief.mjs spec`'s check, specFromIssue), else null. Pure. */
export function readyBodyRefusal(title, body) {
  const r = specFromIssue({ number: 0, title: String(title || ""), body: String(body || ""), state: "open" });
  return r.error ? `refused: a \`ready\` issue must pass brief.mjs spec, which reads: ${r.error.replace(/^#0: /, "")}. Add a \`Files (OWNED):\` line naming each backticked path, or file it without \`ready\`.` : null;
}

/** The `<n>.md` files of a --each directory, ascending n, and the names it ignores. Pure. */
export function eachPlan(names) {
  const files = names.filter((f) => /^\d{1,7}\.md$/.test(f)).map((f) => ({ n: Number(f.slice(0, -3)), file: f })).sort((a, b) => a.n - b.n);
  return { files, ignored: names.filter((f) => !/^\d{1,7}\.md$/.test(f)).sort() };
}

/** One new issue's checked request: { title, body, labels } or { error, code }. */
function prepareIssue({ title, file, labels }, { readFile, host }) {
  title = String(title ?? "").trim();
  if (!title || !file) return { error: "needs a title and a body file", code: 1 };
  let raw;
  try { raw = readFile(file); } catch (e) { return { error: `cannot read ${file}: ${e.message}`, code: 1 }; }
  if (!String(raw || "").trim()) return { error: `refused: ${file} is empty`, code: 1 };
  const ready = labels.some((x) => x.toLowerCase() === "ready");
  const why = bodyRefusal(raw) || createLabelsRefusal(labels) || (ready ? readyBodyRefusal(title, raw) : null);
  if (why) return { error: why, code: 1 };
  return { title, body: withFooter(raw, host), labels };
}

const isBatch = (labels) => (labels || []).some((l) => String(l).trim().toLowerCase() === "batch");

/** #15015 m1: the D-059 intake gate at filing. `check(labels)` answers null when the issue may be created, else
 *  { error, code }: a `batch`-labelled create reads the live count first (every time: other sessions file too);
 *  unread → code 3; INTAKE_PAUSE_AT or more open → code 1 unless `override` (Bryce's counted "up to N batches") still
 *  has room, and each create at or past the pause spends one. Other labels read nothing. */
export function batchGate(api, override = 0) {
  let spent = 0;
  return (labels) => {
    if (!isBatch(labels)) return null;
    const open = openBatchCount({ api });
    if (open == null) return { error: "the open `batch` count could not be read: the D-059 intake gate fails closed; retry when GitHub answers", code: 3 };
    if (open < INTAKE_PAUSE_AT) return null;
    if (spent < override) { spent++; return null; }
    return { error: `refused: ${open} open \`batch\` issues (D-059 pauses intake at ${INTAKE_PAUSE_AT})${override ? `; --batch-override ${override} is spent` : ""}: park the rows in the staging issue (one comment: each draft's title, labels and body)`, code: 1 };
  };
}

/** --batch-override's count: 0 when absent, null when it is not a whole number from 1 up. */
const overrideArg = (a) => { const v = a.values["--batch-override"]; return v === undefined ? 0 : /^[1-9]\d{0,3}$/.test(v) ? Number(v) : null; };

/** The newest issues, to see whether a create that got no clear answer landed (#15023 R45). */
const NEWEST = `gh api 'repos/${REPO}/issues?state=all&sort=created&per_page=5' --jq '.[]|[.number,.title]|@tsv'`;

/** Create one prepared issue, then its labels in one POST: { n, url } or { error, n?, unsure? }. Only a 4xx says
 *  nothing was created: a timeout, a 5xx or a reply without a number is `unsure` (a POST is never re-sent). */
function createIssue(p, api) {
  const c = api("issues", { method: "POST", body: { title: p.title, body: p.body } });
  const n = c.json?.number;
  if (c.error || !n) {
    const unsure = !(c.status >= 400 && c.status < 500);
    return { unsure, error: `creating the issue failed: ${c.error ? errText(c) : "no number in the reply"}${unsure ? `; it may exist (no clear refusal): read the newest issues before any re-run: ${NEWEST}` : ""}` };
  }
  const url = c.json.html_url || "";
  if (p.labels.length) {
    const l = api(`issues/${n}/labels`, { method: "POST", body: { labels: p.labels } });
    if (l.error) return { n, url, error: `created #${n} ${url} but adding labels [${p.labels.join(", ")}] failed: ${errText(l)}; repair: gh api -X POST repos/${REPO}/issues/${n}/labels ${p.labels.map((x) => `-f "labels[]=${x}"`).join(" ")}` };
  }
  return { n, url };
}

function newIssue(a, { api, readFile, log, root }) {
  const labels = a.seq.filter((s) => s.name === "--label").map((s) => String(s.value).trim()).filter(Boolean);
  if (!String(a.values["--title"] ?? "").trim() || a.values["--body-file"] === undefined) { log(`gh-post --new-issue needs --title and --body-file\n${USAGE}`); return 1; }
  const p = prepareIssue({ title: a.values["--title"], file: resolveBodyPath(a.values["--body-file"], { root }), labels }, { readFile, host: a.host });
  if (p.error) { log(`gh-post ${p.error}`); return p.code; }
  if (a.flags.has("--dry-run")) {
    log(`gh-post --dry-run: would create issue "${p.title}"${labels.length ? ` then POST labels [${labels.join(", ")}] in one call` : ""}:\n${p.body}`);
    return 0;
  }
  const no = batchGate(api, a.override)(p.labels);
  if (no) { log(`gh-post ${no.error} (nothing filed)`); return no.code; }
  const r = createIssue(p, api);
  if (r.error) { log(`gh-post: ${r.error}`); return 3; }
  log(`created #${r.n} ${r.url}`.trim());
  return 0;
}

/** --batch rows: [{ title, file, labels }] or { error }. `bodyFile` (or `body_file`) resolves beside the rows file
 *  first, then as a --body-file does. Pure but for `exists`. */
export function batchRows(json, rowsFile, { root = ROOT, exists = fs.existsSync } = {}) {
  if (!Array.isArray(json) || !json.length) return { error: "the rows file must hold a non-empty JSON array" };
  const rows = [];
  for (const [i, r] of json.entries()) {
    const bf = r?.bodyFile ?? r?.body_file;
    const labels = r?.labels ?? [];
    if (!r || typeof r !== "object" || typeof r.title !== "string" || typeof bf !== "string" || !Array.isArray(labels) || labels.some((l) => typeof l !== "string")) {
      return { error: `row ${i + 1}: needs {"title": string, "bodyFile": string, "labels": [string]}` };
    }
    const beside = path.resolve(path.dirname(rowsFile), bf);
    const file = path.isAbsolute(bf) ? bf : exists(beside) ? beside : resolveBodyPath(bf, { root, exists });
    rows.push({ title: r.title, file, labels: labels.map((l) => l.trim()).filter(Boolean) });
  }
  return { rows };
}

/** Where a stopped --batch writes the rows it did not create: `<rows>.left.json` beside the rows file (so each
 *  relative bodyFile still resolves); a left file is rewritten in place. Pure. */
export const leftFile = (rowsFile) => rowsFile.replace(/(?:\.left)?(?:\.json)?$/, "") + ".left.json";

function batch(a, { api, readFile, writeFile, log, root }) {
  const rowsFile = resolveBodyPath(a.values["--batch"], { root });
  let json;
  try { json = JSON.parse(readFile(rowsFile)); } catch (e) { log(`gh-post --batch: cannot read ${rowsFile}: ${e.message}`); return 1; }
  const plan = batchRows(json, rowsFile, { root });
  if (plan.error) { log(`gh-post --batch: ${plan.error} (nothing filed)`); return 1; }
  const prepared = [];
  for (const [i, row] of plan.rows.entries()) {
    const p = prepareIssue(row, { readFile, host: a.host });
    if (p.error) { log(`gh-post --batch: row ${i + 1} "${row.title}": ${p.error} (nothing filed)`); return p.code; }
    prepared.push(p);
  }
  if (a.flags.has("--dry-run")) {
    for (const p of prepared) log(`gh-post --dry-run: would create "${p.title}"${p.labels.length ? ` labels [${p.labels.join(", ")}]` : ""} (${p.body.length} chars)`);
    return 0;
  }
  const made = [];
  const gate = batchGate(api, a.override);
  for (const [i, p] of prepared.entries()) {
    const no = gate(p.labels);
    const r = no ? { error: no.error } : createIssue(p, api);
    if (r.n) { made.push(r.n); log(`created #${r.n} ${r.url}`.trim()); }
    if (r.error) {
      log(`gh-post --batch: row ${i + 1} "${p.title}": ${r.error}`);
      const from = r.n ? i + 1 : i;
      const left = prepared.slice(r.unsure ? from + 1 : from).map((x) => `"${x.title}"`);
      if (left.length) log(`gh-post --batch: stopped; not filed: ${left.join(", ")}`);
      if (r.unsure) log(`gh-post --batch: row ${i + 1} "${p.title}" may exist: if it does, delete the first row of the left file before the re-run`);
      if (from < json.length) {
        const out = leftFile(rowsFile);
        try { writeFile(out, JSON.stringify(json.slice(from), null, 2) + "\n"); log(`gh-post --batch: wrote the ${json.length - from} row(s) left; re-run: node tools/ci/gh-post.mjs --batch ${out}`); }
        catch (e) { log(`gh-post --batch: could not write ${out}: ${e.message}; re-run only rows ${from + 1}-${json.length}`); }
      }
      if (made.length) log(`gh-post --batch: filed ${made.map((x) => `#${x}`).join(" ")}`);
      return no ? no.code : 3;
    }
  }
  log(`gh-post --batch: filed ${made.map((x) => `#${x}`).join(" ")}`);
  return 0;
}

function editBody(a, { api, readFile, log, root }) {
  const n = a.values["--issue"];
  if (!/^\d{1,7}$/.test(n || "") || a.values["--body-file"] === undefined) { log(`gh-post --edit-body needs --issue <n> and --body-file <file>\n${USAGE}`); return 1; }
  const file = resolveBodyPath(a.values["--body-file"], { root });
  let raw;
  try { raw = readFile(file); } catch (e) { log(`gh-post: cannot read ${file}: ${e.message}`); return 1; }
  if (!String(raw || "").trim()) { log(`gh-post refused: ${file} is empty`); return 1; }
  const why = bodyRefusal(raw);
  if (why) { log(`gh-post ${why}`); return 1; }
  const body = withFooter(raw, a.host);
  if (a.flags.has("--dry-run")) { log(`gh-post --dry-run: would PATCH /issues/${n} body (${body.length} chars):\n${body}`); return 0; }
  const r = api(`issues/${n}`, { method: "PATCH", body: { body } });
  if (r.shrinkRefused) {   // github-api's advice names its own option; gh-post has no such flag (#15023 R43)
    const what = errText(r).replace(/[;.] pass allowShrink: true[^(]*/i, " ").trim();
    log(`gh-post refused: ${what.replace(/^refused: /, "")}. gh-post has no shrink override: keep the sections the new body drops, or make the cut line by line with node tools/ci/gh-body.mjs --issue ${n} --drop|--replace … --allow-shrink`);
    return 1;
  }
  if (r.error) { log(`gh-post: editing #${n}'s body failed: ${errText(r)}`); return 3; }
  log(r.json?.html_url || `edited #${n}'s body`);
  return 0;
}

function each(a, { api, readFile, readDir, log, root }) {
  const dir = resolveBodyPath(a.values["--each"], { root });
  let names;
  try { names = readDir(dir); } catch (e) { log(`gh-post: cannot read ${dir}: ${e.message}`); return 1; }
  const { files, ignored } = eachPlan(names);
  if (!files.length) { log(`gh-post --each: no <n>.md files in ${dir}`); return 1; }
  if (ignored.length) log(`gh-post --each: ignoring ${ignored.join(", ")} (not <n>.md)`);
  const bodies = [];
  for (const f of files) {
    let raw;
    try { raw = readFile(path.join(dir, f.file)); } catch (e) { log(`gh-post: cannot read ${f.file}: ${e.message}`); return 1; }
    const why = !String(raw || "").trim() ? "refused: empty body" : bodyRefusal(raw) || routeRefusal(raw);
    if (why) { log(`gh-post ${f.file} ${why} (nothing posted)`); return 1; }
    bodies.push({ ...f, body: withFooter(raw, a.host) });
  }
  if (a.flags.has("--dry-run")) { for (const b of bodies) log(`gh-post --dry-run: would post ${b.file} on #${b.n} (${b.body.length} chars)`); return 0; }
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const r = api(`issues/${b.n}/comments`, { method: "POST", body: { body: b.body } });
    if (r.error) {
      log(`gh-post: posting ${b.file} on #${b.n} failed: ${errText(r)}`);
      log(`gh-post --each: stopped; not posted: ${bodies.slice(i).map((x) => x.file).join(", ")}`);
      return 3;
    }
    log(r.json?.html_url || `posted ${b.file} on #${b.n}`);
  }
  return 0;
}

export function main(argv, { api = githubApi, post = (n, body) => api(`issues/${n}/comments`, { method: "POST", body: { body } }),
  stdin = readStdin, readFile = (f) => fs.readFileSync(f, "utf8"), writeFile = (f, text) => fs.writeFileSync(f, text), readDir = (d) => fs.readdirSync(d), log = console.log, root = ROOT } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  const a = parseArgs(argv, { values: ["--issue", "--pr", "--body-file", "--title", "--label", "--each", "--batch", "--footer", "--batch-override"], bools: ["--dry-run", "--new-issue", "--edit-body"], multi: ["--label"] });
  if (a.error) { log(`${a.error}\n${USAGE}`); return 1; }
  a.host = String(a.values["--footer"] ?? "claude").trim().toLowerCase();
  if (!footerFor(a.host)) { log(`--footer takes one of ${Object.keys(FOOTER_HOSTS).join(", ")}\n${USAGE}`); return 1; }
  a.override = overrideArg(a);
  if (a.override == null || (a.override && !a.flags.has("--new-issue") && !("--batch" in a.values))) { log(`--batch-override takes a count from 1 up and goes with --new-issue or --batch\n${USAGE}`); return 1; }
  const modes = ["--issue", "--pr", "--each", "--batch"].filter((m) => m in a.values).length + (a.flags.has("--new-issue") ? 1 : 0);
  if (modes !== 1) { log(USAGE); return 1; }
  if (a.flags.has("--new-issue")) {
    if (a.flags.has("--edit-body")) { log(`--edit-body and --new-issue are separate modes\n${USAGE}`); return 1; }
    return newIssue(a, { api, readFile, log, root });
  }
  if (("--title" in a.values) || a.seq.length) { log(`--title and --label go with --new-issue\n${USAGE}`); return 1; }
  if ("--batch" in a.values) {
    if (a.flags.has("--edit-body") || "--body-file" in a.values) { log(`--batch reads its rows' own files; drop --body-file / --edit-body\n${USAGE}`); return 1; }
    return batch(a, { api, readFile, writeFile, log, root });
  }
  if (a.flags.has("--edit-body")) {
    if (!("--issue" in a.values)) { log(`--edit-body takes --issue <n> (a PR body: tools/ci/gh-body.mjs)\n${USAGE}`); return 1; }
    return editBody(a, { api, readFile, log, root });
  }
  if ("--each" in a.values) {
    if ("--body-file" in a.values) { log(`--each reads its own files; drop --body-file\n${USAGE}`); return 1; }
    return each(a, { api, readFile, readDir, log, root });
  }
  const n = a.values["--issue"] ?? a.values["--pr"];
  if (!/^\d{1,7}$/.test(n || "")) { log(USAGE); return 1; }
  const file = a.values["--body-file"] !== undefined ? resolveBodyPath(a.values["--body-file"], { root }) : null;
  let raw;
  try { raw = file !== null ? readFile(file) : stdin(); }
  catch (e) { log(`gh-post: cannot read ${file}: ${e.message}`); return 1; }
  if (!String(raw || "").trim()) { log("gh-post refused: empty body (pass --body-file or pipe it on stdin)"); return 1; }
  const why = bodyRefusal(raw) || routeRefusal(raw);
  if (why) { log(`gh-post ${why}`); return 1; }
  const body = withFooter(raw, a.host);
  if (a.flags.has("--dry-run")) { log(`gh-post --dry-run: would post on #${n}:\n${body}`); return 0; }
  const r = post(Number(n), body);
  if (r.error) { log(`gh-post: posting on #${n} failed: ${errText(r)}`); return 3; }
  log(r.json?.html_url || `posted on #${n}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
