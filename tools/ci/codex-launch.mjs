#!/usr/bin/env node
// codex-launch.mjs — a Codex orchestrator's worker launch (D-083 (1), #12915): claim, admit-capped
// `codex cloud exec`, the task URL as the receipt on the claim, a release when the launch fails.
// @doc Codex orchestrator launch (D-083): claim the issue, admit-capped `codex cloud exec`, task URL into the claim.
// @section runner
// @skill dispatcher
//
//   node tools/ci/codex-launch.mjs --issue <n> --env <id> [--base <branch>] [--admit N] [--brief-file <f>]
//                                  [--attempts N] [--dry-run]
//   node tools/ci/codex-launch.mjs --status [--issue <n>]
//
// Launch, in order (each step stops the run on a refusal or error):
//   1. admit: `--admit N` (or $APEX_ADMIT, brief.mjs admitArg), else the `admit N` line `node tools/ci/status-board.mjs`
//      prints. admit 0 refuses (exit 1): no new PR-owning worker this checkpoint.
//   2. the launch rule: the issue is open, `ready`, carries no LAUNCH_SKIP label but `claimed`
//      (ready-sweep.mjs), no `lane:<host>` for another host, no open PR names it (open-pr.mjs refsIssue), and no live
//      claim blocks it (open-pr.mjs claimState: releases void, scoped claims do not block). A `claimed` label with no
//      live claim behind it is label-only and does not refuse.
//   3. posts `claims #<n> — codex:pending` and adds `claimed`.
//   4. runs `codex cloud exec --env <id> --branch <base> [--attempts N] "<brief>"`; the CLI prints only the task URL.
//      The brief is `--brief-file` (e.g. `brief.mjs render` output), else a short default naming the issue and the
//      worker's branch `codex/<n>-<slug>`.
//   5. edits the claim to `claims #<n> — codex:<task id>` plus the task URL (the receipt; steer it on GitHub only,
//      the CLI cannot message a cloud task).
//   On a launch error (non-zero exit or no URL printed) it posts `releases #<n> — codex:pending` and removes `claimed`
//   (exit 3).
// `--dry-run` reads nothing and writes nothing: it prints every gh and codex call it would make, in order.
// `--status` runs `codex cloud list --json` and prints one line per task; with `--issue <n>` it maps that issue's live
// `codex:<task>` claims to their task status.
//
// GitHub writes go through `gh api` REST (D-063); `$GH_BIN` and `$CODEX_BIN` name the binaries (tests use stubs).
// It never reads, echoes or writes the Codex login (tools/env/codex-login.mjs owns it); every `codex` call runs with
// CODEX_HOME set to the environment's saved sign-in home when there is one (vendor-doctor.mjs codexHome).
// Exit: 0 launched (or printed), 1 refused / usage, 3 a gh or codex error.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { REPO, DEPLOY } from "./github-api.mjs";
import { LAUNCH_SKIP, laneReserved } from "./ready-sweep.mjs";
import { claimState, refsIssue } from "./open-pr.mjs";
import { admitArg } from "./brief.mjs";
import { labelsOf } from "./lib/gh-rows.mjs";
import { withFooter } from "./lib/write-guard.mjs";
import { codexHome } from "./vendor-doctor.mjs";

export const PENDING = "codex:pending";
export const USAGE = "usage: node tools/ci/codex-launch.mjs --issue <n> --env <id> [--base <branch>] [--admit N] [--brief-file <f>] [--attempts N] [--dry-run]\n"
  + "       node tools/ci/codex-launch.mjs --status [--issue <n>]";

const VALUES = ["--issue", "--env", "--base", "--admit", "--brief-file", "--attempts"];
const BOOLS = ["--dry-run", "--status", "--help", "-h"];
/** argv → {values, flags} or {error}. `--k v` and `--k=v`. Pure. */
export function parseArgs(argv) {
  const values = {}, flags = new Set();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], eq = a.indexOf("="), k = eq > 0 ? a.slice(0, eq) : a;
    if (BOOLS.includes(a)) { flags.add(a); continue; }
    if (!VALUES.includes(k)) return { error: `codex-launch: unknown argument ${a}` };
    const v = eq > 0 ? a.slice(eq + 1) : argv[++i];
    if (v == null || v === "") return { error: `codex-launch: ${k} needs a value` };
    values[k] = v;
  }
  return { values, flags };
}

/** The task id a `codex cloud exec` URL names (its last path segment), else "". Pure. */
export const taskIdOf = (url) => (/^https?:\/\/\S+/.test(String(url || "")) ? String(url).replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() : "");
/** The task URL in `codex cloud exec` stdout: the last line that is an http(s) URL, else "". Pure. */
export const taskUrlOf = (stdout) => String(stdout || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => /^https?:\/\/\S+$/.test(l)).pop() || "";
/** The `admit N` count in status-board.mjs output, else NaN. Pure. */
export const admitFromBoard = (text) => { const m = /^admit (\d+)\b/m.exec(String(text || "")); return m ? Number(m[1]) : NaN; };
/** The worker's branch for issue n: `codex/<n>-<slug of the title>` (Steward §Codex). Pure. */
export const branchFor = (n, title) => `codex/${n}-${String(title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "task"}`;

export const claimBody = (n) => withFooter(`claims #${n} — ${PENDING}`, "codex");
export const receiptBody = (n, url) => withFooter(`claims #${n} — codex:${taskIdOf(url) || "<task id>"}\n\nCodex Cloud task: ${url} (D-083; steer it on GitHub only)`, "codex");
export const releaseBody = (n, why) => withFooter(`releases #${n} — ${PENDING}\n\nThe Codex Cloud launch failed: ${why}`, "codex");

/** The default brief when no --brief-file is given. Pure. */
export function defaultBrief(issue) {
  const n = issue.number;
  return [
    `ISSUE ${n}: ${String(issue.title || "").trim()}`,
    `You are a Codex Cloud worker launched by the Codex orchestrator (D-083). Do issue #${n} in ${REPO}: read its body first (https://github.com/${REPO}/issues/${n}); AGENTS.md binds.`,
    `Branch: ${branchFor(n, issue.title)}. Open a draft PR that closes #${n} at your first commit (lane:codex); the claim on #${n} names this task.`,
    "Steering reaches you only on GitHub (the PR's Hand-off `next:` or an `orchestrator:` comment).",
  ].join("\n");
}

/** Why the launch is refused, else null. `issue` the GitHub issue, `comments` its comments, `prs` the open PRs. Pure. */
export function launchRefusal({ admit, issue, comments = [], prs = [] }) {
  if (!Number.isFinite(admit)) return "codex-launch refused: admit unreadable (pass --admit N, or fix status-board.mjs's `admit N` line)";
  if (admit <= 0) return `codex-launch refused: admit ${admit} — no new PR-owning worker this checkpoint (status-board.mjs)`;
  if (!issue || issue.pull_request) return "codex-launch refused: not an issue";
  const n = issue.number;
  if (issue.state && issue.state !== "open") return `codex-launch refused: #${n} is ${issue.state}`;
  const labels = labelsOf(issue);
  if (!labels.includes("ready")) return `codex-launch refused: #${n} is not \`ready\``;
  const skip = LAUNCH_SKIP.filter((l) => l !== "claimed" && labels.includes(l));
  if (skip.length) return `codex-launch refused: #${n} carries ${skip.map((l) => `\`${l}\``).join(", ")} (the launch rule)`;
  const lane = laneReserved(issue);
  if (lane && lane !== "codex") return `codex-launch refused: #${n} is reserved for lane:${lane}`;
  const pr = prs.find((p) => refsIssue(p.body, n));
  if (pr) return `codex-launch refused: open PR #${pr.number} already names #${n}`;
  const { blocking } = claimState(comments, n);
  if (blocking) return `codex-launch refused: #${n} has a live claim by ${blocking.owner}${blocking.url ? ` (${blocking.url})` : ""}`;
  return null;
}

const q = (s) => (/^[\w@%+=:,./-]+$/.test(String(s)) ? String(s) : `'${String(s).replace(/'/g, `'\\''`)}'`);
/** One call as a shell line (for --dry-run and errors). Pure. */
export const shellLine = (bin, args) => [bin, ...args].map(q).join(" ");

/** The gh/codex argv of every step. Pure. */
export const calls = {
  issue: (n) => ["api", `repos/${REPO}/issues/${n}`],
  comments: (n) => ["api", "--paginate", `repos/${REPO}/issues/${n}/comments?per_page=100`, "--jq", ".[]"],
  prs: () => ["api", "--paginate", `repos/${REPO}/pulls?state=open&per_page=100`, "--jq", ".[] | {number, body}"],
  post: (n, body) => ["api", "-X", "POST", `repos/${REPO}/issues/${n}/comments`, "-f", `body=${body}`],
  addLabel: (n) => ["api", "-X", "POST", `repos/${REPO}/issues/${n}/labels`, "-f", "labels[]=claimed"],
  edit: (id, body) => ["api", "-X", "PATCH", `repos/${REPO}/issues/comments/${id}`, "-f", `body=${body}`],
  dropLabel: (n) => ["api", "-X", "DELETE", `repos/${REPO}/issues/${n}/labels/claimed`],
  exec: ({ env, base, attempts, brief }) => ["cloud", "exec", "--env", env, "--branch", base, ...(attempts ? ["--attempts", String(attempts)] : []), brief],
  list: () => ["cloud", "list", "--json"],
  board: () => ["tools/ci/status-board.mjs"],
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** The default runner: spawnSync, no shell, stdout/stderr as text. */
export const spawnRun = (bin, args, env = process.env) => {
  const r = spawnSync(bin, args, { cwd: ROOT, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { status: r.error ? 127 : r.status, stdout: r.stdout || "", stderr: r.error ? String(r.error.message) : (r.stderr || "") };
};
/** Parse gh output: one JSON document, or one per line (`--jq .[]` on a paginated list). */
export function parseJson(text) {
  const t = String(text || "").trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch { return t.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)); }
}
const firstLine = (s) => String(s || "").trim().split(/\r?\n/)[0].slice(0, 200);
class StepError extends Error {}

export function main(argv, { env = process.env, run = spawnRun, log = console.log, read = (f) => fs.readFileSync(f, "utf8") } = {}) {
  const a = parseArgs(argv);
  if (a.error) { log(`${a.error}\n${USAGE}`); return 1; }
  if (a.flags.has("--help") || a.flags.has("-h")) { log(USAGE); return 0; }
  const v = a.values, dry = a.flags.has("--dry-run");
  const GH = env.GH_BIN || "gh", CODEX = env.CODEX_BIN || "codex";
  const n = v["--issue"];
  if (n != null && !/^\d{1,7}$/.test(n)) { log(`codex-launch: --issue ${n} is not an issue number\n${USAGE}`); return 1; }
  const home = codexHome(env), codexEnv = home ? { ...env, CODEX_HOME: home } : env;
  const step = (bin, args, what) => {
    const r = run(bin, args, bin === CODEX ? codexEnv : env);
    if (r.status !== 0) throw new StepError(`${what} failed (exit ${r.status}): ${firstLine(r.stderr || r.stdout)}`);
    return r.stdout;
  };
  const gh = (args, what) => parseJson(step(GH, args, what));

  if (a.flags.has("--status")) {
    if (dry) { log(shellLine(CODEX, calls.list())); if (n) log(shellLine(GH, calls.comments(n))); return 0; }
    try {
      const j = parseJson(step(CODEX, calls.list(), "codex cloud list"));
      const tasks = Array.isArray(j) ? j : Array.isArray(j?.tasks) ? j.tasks : [];
      if (!n) { for (const t of tasks) log(`${t.id} ${t.status} ${t.environment_id || "-"} ${t.url || ""}`); log(`= codex-launch --status: ${tasks.length} task${tasks.length === 1 ? "" : "s"}`); return 0; }
      const live = claimState(gh(calls.comments(n), `read #${n} comments`) || [], n).live.filter((c) => /^codex:/.test(c.owner));
      for (const c of live) {
        const id = c.owner.slice("codex:".length), t = tasks.find((x) => x.id === id);
        log(`#${n} ${c.owner} ${t ? `${t.status} ${t.url || ""}` : id === "pending" ? "launch not yet receipted" : "no such task in codex cloud list"}`);
      }
      log(`= codex-launch --status #${n}: ${live.length} live codex claim${live.length === 1 ? "" : "s"}`);
      return 0;
    } catch (e) { if (!(e instanceof StepError)) throw e; log(`codex-launch: ${e.message}`); return 3; }
  }

  if (!n || !v["--env"]) { log(USAGE); return 1; }
  const base = v["--base"] || DEPLOY, attempts = v["--attempts"];
  if (attempts != null && !/^[1-4]$/.test(attempts)) { log("codex-launch: --attempts is 1–4"); return 1; }
  let admit = admitArg(argv, env);
  let brief = null;
  if (v["--brief-file"]) {
    try { brief = read(v["--brief-file"]).trim(); } catch (e) { log(`codex-launch: cannot read ${v["--brief-file"]}: ${e.message}`); return 1; }
    if (!brief) { log(`codex-launch: ${v["--brief-file"]} is empty`); return 1; }
  }

  if (dry) {
    if (admit === null) log(shellLine(process.execPath, calls.board()));
    else log(`# admit ${admit}${admit === 0 ? " (would refuse)" : ""}`);
    for (const c of [calls.issue(n), calls.comments(n), calls.prs(), calls.post(n, claimBody(n)), calls.addLabel(n)]) log(shellLine(GH, c));
    log(shellLine(CODEX, calls.exec({ env: v["--env"], base, attempts, brief: brief ?? `<default brief for #${n}>` })));
    log(shellLine(GH, calls.edit("<claim comment id>", receiptBody(n, "<task url>"))));
    log(`# on a launch error instead:\n${shellLine(GH, calls.post(n, releaseBody(n, "<why>")))}\n${shellLine(GH, calls.dropLabel(n))}`);
    return 0;
  }

  let claim = null;
  try {
    if (admit === null) admit = admitFromBoard(step(process.execPath, calls.board(), "status-board.mjs"));
    if (admit === 0) { log(launchRefusal({ admit })); return 1; }
    const issue = gh(calls.issue(n), `read #${n}`);
    const comments = gh(calls.comments(n), `read #${n} comments`) || [];
    const prs = gh(calls.prs(), "read open PRs") || [];
    const why = launchRefusal({ admit, issue, comments: Array.isArray(comments) ? comments : [comments], prs: Array.isArray(prs) ? prs : [prs] });
    if (why) { log(why); return 1; }
    claim = gh(calls.post(n, claimBody(n)), `claim on #${n}`);
    // A POST that answers without a comment id leaves nothing to edit or release by id: stop before the exec.
    if (!claim?.id) { claim = null; throw new StepError(`claim on #${n} returned no comment id: check #${n} for a stray claim`); }
    log(`claimed #${n}: ${claim.html_url || "(no url)"}`);
    gh(calls.addLabel(n), `label claimed on #${n}`);
    const r = run(CODEX, calls.exec({ env: v["--env"], base, attempts, brief: brief ?? defaultBrief(issue) }), codexEnv);
    const url = r.status === 0 ? taskUrlOf(r.stdout) : "";
    if (!url) {
      const err = r.status !== 0 ? `codex cloud exec exit ${r.status}: ${firstLine(r.stderr)}` : "codex cloud exec printed no task URL";
      log(`codex-launch: ${err}`);
      gh(calls.post(n, releaseBody(n, err)), `release on #${n}`);
      gh(calls.dropLabel(n), `unlabel claimed on #${n}`);
      log(`released #${n}`);
      return 3;
    }
    gh(calls.edit(claim.id, receiptBody(n, url)), `receipt on the #${n} claim`);
    log(`launched #${n}: ${url} (claim ${claim.html_url || claim.id} now names codex:${taskIdOf(url)})`);
    return 0;
  } catch (e) {
    if (!(e instanceof StepError)) throw e;
    log(`codex-launch: ${e.message}${claim ? ` — the claim stands (${claim.html_url || claim.id}): release it by hand if no task runs` : ""}`);
    return 3;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
