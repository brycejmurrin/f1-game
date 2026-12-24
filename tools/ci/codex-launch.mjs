#!/usr/bin/env node
// codex-launch.mjs — a Codex orchestrator's worker launch (D-083 (1), #12915): claim, admit-capped
// Cloud exec, the task URL as the receipt on the claim, and a release when the launch fails.
// @doc Launch a claimed Codex Cloud worker through the pinned gateway or legacy CLI and record its URL.
// @section runner
// @skill dispatcher
//
//   node tools/ci/codex-launch.mjs --issue <n> [--env <id>] [--base <branch>] [--admit N] [--brief-file <f>]
//                                  [--attempts N] [--transport gateway|cli] [--dry-run]
//   node tools/ci/codex-launch.mjs --status [--issue <n>] [--transport gateway|cli]
//
// Launch, in order (each step stops the run on a refusal or error):
//   1. admit: the `admit N` line `node tools/ci/status-board.mjs` prints; `admit ?` (board data missing) refuses. `--admit N`
//      (or $APEX_ADMIT, brief.mjs admitArg) may lower that number, never raise it. admit 0 refuses (exit 1): no new
//      PR-owning worker this checkpoint.
//   2. the launch rule: the issue is open, `ready`, carries no LAUNCH_SKIP label but `claimed`
//      (ready-sweep.mjs), no `lane:<host>` for another host, no open PR names it (open-pr.mjs refsIssue), and no live
//      claim blocks it (open-pr.mjs claimState: releases void, scoped claims do not block). A `claimed` label with no
//      live claim behind it is label-only and does not refuse.
//   3. posts `claims #<n> — codex:pending-<launch UUID>`, re-reads the comments, and stands down (releases its own claim,
//      exit 1) when an older live claim is there: of two launchers the later claim yields (#14153). A POST that failed is
//      looked up by its UUID, never sent twice. Then adds `claimed`.
//   4. launches through the pinned gateway when configured, otherwise through the legacy CLI.
//      The brief is `--brief-file` (e.g. `brief.mjs render` output), else a short default naming the issue and the
//      worker's branch `codex/<n>-<slug>`.
//   5. prints the task URL, posts `claims #<n> — codex:<task id>` plus that URL (the receipt), then releases the pending owner.
//   A launch that provably never started (the binary did not run, or a gateway refusal in GATEWAY_PRESTART) removes
//   `claimed` and releases exactly its own claim (exit 3). Any other outcome is UNKNOWN: a worker may be running, so the
//   claim stays, nothing is retried, and the owner to release by hand is printed (exit 3).
// `--dry-run` reads nothing and writes nothing: it prints every gh and codex call it would make, in order.
// `--status` lists through the selected transport and prints one line per task; with `--issue <n>` it maps that issue's live
// `codex:<task>` claims to their task status.
//
// GitHub writes go through `gh api` REST (D-063); `$GH_BIN` and `$CODEX_BIN` name the binaries (tests use stubs).
// It never reads, echoes or writes the Codex login (tools/env/codex-login.mjs owns it); every `codex` call runs with
// CODEX_HOME set to the environment's saved sign-in home when there is one (vendor-doctor.mjs codexHome).
// Exit: 0 launched (or printed), 1 refused / usage, 3 a gh or codex error.
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { REPO, DEPLOY } from "./github-api.mjs";
import { LAUNCH_SKIP, laneReserved } from "./ready-sweep.mjs";
import { claimState, pendingLaunch, refsIssue } from "./open-pr.mjs";
import { admitArg } from "./brief.mjs";
import { labelsOf } from "./lib/gh-rows.mjs";
import { withFooter } from "./lib/write-guard.mjs";
import { codexHome } from "./vendor-doctor.mjs";

/** The claim owner of one launch attempt until its receipt: unique, so a release voids no other launcher's claim. Pure. */
export const pendingOwner = (uuid) => `codex:pending-${uuid}`;
/** The codex-cloud-gateway.py errors raised before the SSH command that starts a thread: nothing can be running. */
export const GATEWAY_PRESTART = ["configure the gateway Tailscale IP, SSH user and ED25519 fingerprint", "configure a valid APEX_SSH_PRIVATE_KEY binding",
  "gateway host key unavailable over managed Tailscale", "gateway ED25519 host key fingerprint mismatch",
  "could not read the prompt", "provide a non-empty prompt via --prompt, --prompt-file or stdin"];
/** Did this run provably start no task? Any doubt is false. `r` a run result, `gateway` its transport. Pure. */
export const neverStarted = (r, gateway) => r.started === false
  || (!!gateway && r.status === 1 && !String(r.stdout || "").trim() && GATEWAY_PRESTART.some((m) => String(r.stderr || "").trim() === `codex-cloud-gateway: ${m}`));
export const USAGE = "usage: node tools/ci/codex-launch.mjs --issue <n> [--env <id>] [--base <branch>] [--admit N] [--brief-file <f>] [--attempts N] [--transport gateway|cli] [--dry-run]\n"
  + "       node tools/ci/codex-launch.mjs --status [--issue <n>] [--transport gateway|cli]";

const VALUES = ["--issue", "--env", "--base", "--admit", "--brief-file", "--attempts", "--transport"];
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
/** The task URL in a legacy CLI line or a JSON gateway receipt. Pure. */
export const taskUrlOf = (stdout) => {
  let url = "";
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const text = line.trim();
    if (/^https?:\/\/\S+$/.test(text)) url = text;
    else if (text.startsWith("{")) {
      try {
        const candidate = JSON.parse(text)?.url;
        if (typeof candidate === "string" && /^https?:\/\/\S+$/.test(candidate)) url = candidate;
      } catch { /* Ignore non-receipt output. */ }
    }
  }
  return url;
};
/** Does a JSON receipt in this output say the turn failed? Pure. */
export const receiptFailed = (stdout) => String(stdout || "").split(/\r?\n/).some((l) => {
  try { return JSON.parse(l)?.status === "failed"; } catch { return false; }
});
/** What to do about a claim POST that failed and may still land. Pure. */
export const lateLine = (n, owner) => `If that claim shows up on #${n}, post \`releases #${n} — ${owner}\``;
/** What to do about a launch that may have started a worker. Pure. */
export const unknownLine = (n, owner) => `#${n} keeps its claim: a worker may be running. Do not relaunch. Find the task (--status), then post \`releases #${n} — ${owner}\` only with evidence`;
/** The `admit N` count in status-board.mjs output, else NaN. Pure. */
export const admitFromBoard = (text) => { const m = /^admit (\d+)\b/m.exec(String(text || "")); return m ? Number(m[1]) : NaN; };
/** The worker's branch for issue n: `codex/<n>-<slug of the title>` (Steward §Codex). Pure. */
export const branchFor = (n, title) => `codex/${n}-${String(title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "task"}`;

export const claimBody = (n, uuid) => withFooter(`claims #${n} — ${pendingOwner(uuid)}`, "codex");
export const receiptBody = (n, url) => withFooter(`claims #${n} — codex:${taskIdOf(url) || "<task id>"}\n\nCodex Cloud task: ${url} (D-083)`, "codex");
export const releaseBody = (n, uuid, why) => withFooter(`releases #${n} — ${pendingOwner(uuid)}\n\n${why}`, "codex");
export const failedWhy = (why) => `The Codex Cloud launch did not start: ${why}`;
export const receiptedWhy = (url) => `Launched: codex:${taskIdOf(url) || "<task id>"} holds the claim.`;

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
  if (!Number.isFinite(admit)) return "codex-launch refused: admit unreadable: status-board.mjs printed no `admit N` (node tools/ci/orch-restore.mjs writes the board data it needs)";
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
  dropLabel: (n) => ["api", "-X", "DELETE", `repos/${REPO}/issues/${n}/labels/claimed`],
  exec: ({ env, base, attempts, brief }) => ["cloud", "exec", "--env", env, "--branch", base, ...(attempts ? ["--attempts", String(attempts)] : []), brief],
  list: () => ["cloud", "list", "--json"],
  board: () => ["tools/ci/status-board.mjs"],
};

const GATEWAY = "tools/env/codex-cloud-gateway.py";
const savedEnvId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}~asenvcfg_[a-z\d_-]+$/i;
const gatewayBrief = (base, brief) => `Target base branch: ${base}. Verify your checkout is based on origin/${base} before starting work, and use ${base} as the PR base.\n\n${brief}`;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** The default runner: spawnSync, no shell, stdout/stderr as text. */
export const spawnRun = (bin, args, env = process.env) => {
  const r = spawnSync(bin, args, { cwd: ROOT, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  // pid 0: the process never existed. A timeout or an output overflow also sets r.error, after it ran.
  return { status: r.error ? 127 : r.status, started: !(r.error && !r.pid), stdout: r.stdout || "", stderr: r.error ? String(r.error.message) : (r.stderr || "") };
};
/** Parse gh output: one JSON document, or one per line (`--jq .[]` on a paginated list). */
export function parseJson(text) {
  const t = String(text || "").trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch { return t.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)); }
}
const asRows = (value) => Array.isArray(value) ? value : value == null ? [] : [value];
const firstLine = (s) => String(s || "").trim().split(/\r?\n/)[0].slice(0, 200);
class StepError extends Error {}

export function main(argv, { env = process.env, run = spawnRun, log = console.log, read = (f) => fs.readFileSync(f, "utf8"), uuid = randomUUID() } = {}) {
  const a = parseArgs(argv);
  if (a.error) { log(`${a.error}\n${USAGE}`); return 1; }
  if (a.flags.has("--help") || a.flags.has("-h")) { log(USAGE); return 0; }
  const v = a.values, dry = a.flags.has("--dry-run");
  const GH = env.GH_BIN || "gh", CODEX = env.CODEX_BIN || "codex";
  const transport = v["--transport"];
  if (transport && transport !== "gateway" && transport !== "cli") {
    log("codex-launch: --transport must be gateway or cli"); return 1;
  }
  const gateway = transport === "gateway" || (!transport && env.APEX_GATEWAY_HOST && !env.CODEX_BIN);
  const cloudBin = gateway ? "python3" : CODEX;
  const launchWhat = gateway ? "codex-cloud-gateway exec" : "codex cloud exec";
  const listWhat = gateway ? "codex-cloud-gateway list" : "codex cloud list";
  const listArgs = gateway ? [GATEWAY, "list", "--json", ...(v["--env"] ? ["--env", v["--env"]] : [])] : calls.list();
  const environmentId = v["--env"] || env.APEX_CODEX_CLOUD_ENV_ID;
  const n = v["--issue"];
  if (n != null && !/^\d{1,7}$/.test(n)) { log(`codex-launch: --issue ${n} is not an issue number\n${USAGE}`); return 1; }
  const home = gateway ? null : codexHome(env), codexEnv = home ? { ...env, CODEX_HOME: home } : env;
  const step = (bin, args, what) => {
    const r = run(bin, args, bin === CODEX ? codexEnv : env);
    if (r.status !== 0) throw new StepError(`${what} failed (exit ${r.status}): ${firstLine(r.stderr || r.stdout)}`);
    return r.stdout;
  };
  const jsonStep = (bin, args, what) => {
    const stdout = step(bin, args, what);
    try { return parseJson(stdout); } catch { throw new StepError(`${what} returned invalid JSON`); }
  };
  const gh = (args, what) => jsonStep(GH, args, what);

  if (a.flags.has("--status")) {
    if (dry) { log(shellLine(cloudBin, listArgs)); if (n) log(shellLine(GH, calls.comments(n))); return 0; }
    try {
      const j = jsonStep(cloudBin, listArgs, listWhat);
      const tasks = Array.isArray(j) ? j : Array.isArray(j?.tasks) ? j.tasks : [];
      if (!n) { for (const t of tasks) log(`${t.id} ${t.status} ${t.environment_id || "-"} ${t.url || ""}`); log(`= codex-launch --status: ${tasks.length} task${tasks.length === 1 ? "" : "s"}`); return 0; }
      const live = claimState(asRows(gh(calls.comments(n), `read #${n} comments`)), n).live.filter((c) => /^codex:/.test(c.owner));
      for (const c of live) {
        const id = c.owner.slice("codex:".length), t = tasks.find((x) => x.id === id);
        log(`#${n} ${c.owner} ${t ? `${t.status} ${t.url || ""}` : id === "pending" || pendingLaunch(c.owner) ? "launch not yet receipted" : `no such task in ${listWhat}`}`);
      }
      log(`= codex-launch --status #${n}: ${live.length} live codex claim${live.length === 1 ? "" : "s"}`);
      return 0;
    } catch (e) { if (!(e instanceof StepError)) throw e; log(`codex-launch: ${e.message}`); return 3; }
  }

  if (!n || !environmentId) { log(USAGE); return 1; }
  if (gateway && !savedEnvId.test(environmentId)) {
    log("codex-launch: gateway requires a saved Cloud environment ID (<accountUUID>~asenvcfg_...), not a ccarenv_ runtime ID");
    return 1;
  }
  const base = v["--base"] || DEPLOY, attempts = v["--attempts"];
  if (attempts != null && !/^[1-4]$/.test(attempts)) { log("codex-launch: --attempts is 1–4"); return 1; }
  const execArgs = (brief) => gateway
    ? [GATEWAY, "exec", "--env", environmentId, "--detach", "--json", "--prompt", gatewayBrief(base, brief)]
    : calls.exec({ env: environmentId, base, attempts, brief });
  const cap = admitArg(argv, env);
  let brief = null;
  if (v["--brief-file"]) {
    try { brief = read(v["--brief-file"]).trim(); } catch (e) { log(`codex-launch: cannot read ${v["--brief-file"]}: ${e.message}`); return 1; }
    if (!brief) { log(`codex-launch: ${v["--brief-file"]} is empty`); return 1; }
  }

  if (dry) {
    if (cap !== null) log(`# --admit ${cap}${cap > 0 ? ": may lower the board's number, never raise it" : " (would refuse)"}`);
    log(shellLine(process.execPath, calls.board()));
    for (const c of [calls.issue(n), calls.comments(n), calls.prs(), calls.post(n, claimBody(n, "<launch uuid>")), calls.comments(n), calls.addLabel(n)]) log(shellLine(GH, c));
    if (gateway) log("# gateway: the brief carries the target base; modern Cloud exec has no --branch or --attempts");
    log(shellLine(cloudBin, execArgs(brief ?? `<default brief for #${n}>`)));
    log(shellLine(GH, calls.post(n, receiptBody(n, "<task url>"))));
    log(shellLine(GH, calls.post(n, releaseBody(n, "<launch uuid>", receiptedWhy("<task url>")))));
    log(`# if the launch provably never started, instead of both:\n${shellLine(GH, calls.dropLabel(n))}\n${shellLine(GH, calls.post(n, releaseBody(n, "<launch uuid>", failedWhy("<why>"))))}`);
    log("# if its outcome is unknown: no write, the claim stays");
    return 0;
  }

  const owner = pendingOwner(uuid);
  let claimed = false, sent = false, labelled = false, launching = false;
  // Only before the exec, or after one that provably never started. The label goes first: once the release is
  // posted another launcher may claim, and its label must survive.
  const release = (why) => {
    if (labelled) { try { gh(calls.dropLabel(n), `unlabel claimed on #${n}`); } catch (e) { if (!(e instanceof StepError)) throw e; log(`codex-launch: ${e.message}`); } }
    gh(calls.post(n, releaseBody(n, uuid, why)), `release on #${n}`);
    claimed = false;
    log(`released #${n} (${owner})`);
  };
  try {
    if (cap !== null && !(cap > 0)) { log(cap === 0 ? launchRefusal({ admit: 0 }) : "codex-launch refused: --admit (or $APEX_ADMIT) is not a number"); return 1; }
    const admit = admitFromBoard(step(process.execPath, calls.board(), "status-board.mjs"));
    if (!(admit > 0)) { log(launchRefusal({ admit })); return 1; }
    if (cap > admit) { log(`codex-launch refused: --admit ${cap} is above the board's admit ${admit}; it may lower that number, never raise it`); return 1; }
    const issue = gh(calls.issue(n), `read #${n}`);
    const comments = gh(calls.comments(n), `read #${n} comments`) || [];
    const prs = gh(calls.prs(), "read open PRs") || [];
    const why = launchRefusal({ admit, issue, comments: asRows(comments), prs: asRows(prs) });
    if (why) { log(why); return 1; }

    let posted = null;
    sent = true;
    try { posted = gh(calls.post(n, claimBody(n, uuid)), `claim on #${n}`); }
    catch (e) { if (!(e instanceof StepError)) throw e; log(`codex-launch: ${e.message}; looking for ${owner} on #${n}`); }
    claimed = !!posted?.id;
    // The re-read decides: it finds a claim whose POST reported failure, and an older claim that landed since the first read.
    const state = claimState(asRows(gh(calls.comments(n), `re-read #${n} comments`)), n);
    const mine = state.live.find((c) => c.owner === owner);
    if (!mine) {
      if (claimed) release("The claim was not readable after posting; nothing was launched.");
      else log(`codex-launch: no claim by ${owner} on #${n}; nothing was launched. ${lateLine(n, owner)}`);
      return 3;
    }
    claimed = true;
    // A real claim beats this pending one even when it is newer: a rival that was first has receipted, and its older
    // pending claim is already released.
    const rival = state.blocking !== mine ? state.blocking : state.live.find((c) => c !== mine && !c.scoped && !pendingLaunch(c.owner));
    if (rival) {
      log(`codex-launch: stood down on #${n}: ${rival.owner} holds it${rival.url ? ` (${rival.url})` : ""}`);
      release(`Stood down: ${rival.owner} holds the issue. Nothing was launched.`);
      return 1;
    }
    log(`claimed #${n}: ${mine.url || "(no url)"} as ${owner}`);
    labelled = true; // before the call: a failed answer may still have added it
    gh(calls.addLabel(n), `label claimed on #${n}`);

    launching = true;
    const r = run(cloudBin, execArgs(brief ?? defaultBrief(issue)), codexEnv);
    if (neverStarted(r, gateway)) {
      launching = false;
      const err = `${launchWhat} exit ${r.status}: ${firstLine(r.stderr)}`;
      log(`codex-launch: ${err}`);
      release(failedWhy(err));
      return 3;
    }
    const url = taskUrlOf(r.stdout);
    // Printed before any write: a failed receipt must not lose the task.
    if (url) log(`codex task for #${n}: ${url}`);
    if (r.status !== 0 || !url || receiptFailed(r.stdout)) {
      log(`codex-launch: ${launchWhat} ${r.status !== 0 ? `exit ${r.status}: ${firstLine(r.stderr)}` : url ? "reported status failed" : "printed no task URL"}`);
      log(unknownLine(n, owner));
      return 3;
    }
    gh(calls.post(n, receiptBody(n, url)), `receipt on #${n}`);
    gh(calls.post(n, releaseBody(n, uuid, receiptedWhy(url))), `release of ${owner} on #${n}`);
    log(`launched #${n}: ${url} (the claim is now codex:${taskIdOf(url)})`);
    return 0;
  } catch (e) {
    if (!(e instanceof StepError)) throw e;
    log(`codex-launch: ${e.message}`);
    if (launching) log(unknownLine(n, owner));
    else if (claimed) {
      try { release(`Nothing was launched: ${e.message}`); }
      catch (e2) { if (!(e2 instanceof StepError)) throw e2; log(`codex-launch: ${e2.message} — nothing was launched; release ${owner} on #${n} by hand`); }
    } else if (sent) log(`codex-launch: nothing was launched. ${lateLine(n, owner)}`);
    return 3;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
