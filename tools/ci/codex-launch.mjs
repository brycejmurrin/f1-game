#!/usr/bin/env node
// codex-launch.mjs — parking-first Codex admission, attended or not (D-#14153, D-#16371).
// @doc Codex launch: reserve on the admission ledger, bind the parked task, deliver its brief once, verify, retire.
// @section runner
// @skill dispatcher
//
//   node tools/ci/codex-launch.mjs reserve --transport dot|gateway|cli --issue <n> [--env <id>] [--base <branch>] [--admit N]
//   node tools/ci/codex-launch.mjs bind|deliver|verify|retire --issue <n> --launch <uuid> [--task <uuid>]
//                                  [--receipt-file <jsonl>] [--brief-file <file>] [--evidence <url>]
//   node tools/ci/codex-launch.mjs --issue <n> [--env <id>] [--base <branch>] [--admit N] [--transport gateway|cli] --dry-run
//   node tools/ci/codex-launch.mjs --transport cli --preflight [--env <id>]
//   node tools/ci/codex-launch.mjs --status [--issue <n>] [--transport gateway]
//
// reserve writes the ledger before claiming and recording creating. Gateway sends only a park
// instruction. Dot and CLI print it for the orchestrator. No transport submits the brief.
// bind confirms the connector comment, posts the real claim and releases the exact pending one.
// deliver consumes permission once. verify is the worker's check before editing and every push: an instruction in the
// delivered brief, not a hook, so nothing here stops a worker that skips it.
// retire requires evidence, also after a start that provably failed: that releases the claim, never the ledger slot.
// Every orchestrator step needs the newest Codex seat on #8679 to be the caller's: a newer seat or a HANDBACK fences it.
// Once the draft PR is open, `codex-admission.mjs move --to done --pr <n>` frees the slot; verify still passes after it.
// reserve and deliver also refuse an issue whose `dependsOn:` names an open issue or PR, or that an open batch lists,
// and a batch issue with a member that an open PR names.
// Never repeat an uncertain create or delivery.
// `--status` lists through the gateway and prints one line per task; with `--issue <n>` it maps that issue's live
// `codex:<task>` claims to their task status.
//
// GitHub writes go through `gh api` REST (D-063); `$GH_BIN` and `$CODEX_BIN` name the binaries (tests use stubs).
// It never reads, echoes or writes the Codex login (tools/env/codex-login.mjs owns it); every `codex` call runs with
// CODEX_HOME set to the environment's saved sign-in home when there is one (vendor-doctor.mjs codexHome).
// Exit: 0 launched (or printed), 1 refused / usage, 3 a gh or codex error.
import { activeLaunch, snapshot, ledgerRepo, transact, openLaunches } from "./codex-admission.mjs";
import { BUS_ISSUE, byCodex, busBlock, codexOrchestratorLive, isEdited } from "./lib/provenance.mjs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { REPO, DEPLOY } from "./github-api.mjs";
import { LAUNCH_SKIP, batchHolders, dependsOnIn, laneReserved, openDeps, prLinks, takenBy } from "./ready-sweep.mjs";
import { claimState, pendingLaunch, refsIssue } from "./open-pr.mjs";
import { admitArg } from "./brief.mjs";
import { getAll, labelsOf } from "./lib/gh-rows.mjs";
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
export const USAGE = "usage: codex-launch.mjs reserve --transport dot|gateway|cli --issue <n> [--env <saved-id>]\n       codex-launch.mjs bind|deliver|verify|retire --issue <n> --launch <uuid> [--task <uuid>] [--receipt-file <jsonl>] [--evidence <url>]\n        node tools/ci/codex-launch.mjs --issue <n> [--env <id>] [--base <branch>] [--admit N] [--transport gateway|cli] [--dry-run]\n"
  + "       node tools/ci/codex-launch.mjs --transport cli --preflight [--env <id>]\n"
  + "       node tools/ci/codex-launch.mjs --status [--issue <n>] [--transport gateway]";

const VALUES = ["--launch", "--task", "--evidence", "--receipt-file", "--issue", "--env", "--base", "--admit", "--brief-file", "--transport"];
const BOOLS = ["--preflight", "--dry-run", "--status", "--help", "-h"];
/** argv → {values, flags} or {error}. `--k v` and `--k=v`. Pure. */
export function parseArgs(argv) {
  const values = {}, flags = new Set();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], eq = a.indexOf("="), k = eq > 0 ? a.slice(0, eq) : a;
    if (BOOLS.includes(a)) { flags.add(a); continue; }
    if (!VALUES.includes(k)) return { error: `codex-launch: unknown argument ${a}` };
    const v = eq > 0 ? a.slice(eq + 1) : argv[++i];
    if (!v || v.startsWith("--")) return { error: `codex-launch: ${k} needs a value` };
    if (Object.hasOwn(values, k)) return { error: "duplicate " + k };
    values[k] = v;
  }
  return { values, flags };
}

/** The task id a gateway URL names (its last path segment), else "". Pure. */
export const taskIdOf = (url) => (/^https?:\/\/\S+/.test(String(url || "")) ? String(url).replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() : "");
/** The task URL in a gateway line or JSON receipt. Pure. */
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

/** Why the launch is refused, else null. `issue` the GitHub issue, `comments` its comments, `prs` the open PRs,
 *  `open` every open issue and PR: it must hold this issue, or the list is not the whole answer. Pure. */
export function launchRefusal({ admit, issue, comments = [], prs = [], open = [] }) {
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
  const lanes = labels.filter((l) => l.startsWith("lane:"));
  if (lanes.length !== 1 || lanes[0] !== "lane:codex") return `codex-launch refused: #${n} must carry \`lane:codex\` and no other lane`;
  const pr = prs.find((p) => refsIssue(p.body, n));
  if (pr) return `codex-launch refused: open PR #${pr.number} already names #${n}`;
  const taken = takenBy(issue, prLinks(prs));
  if (taken) return `codex-launch refused: open PR #${taken.pr} already names #${taken.issue}${taken.issue === Number(n) ? "" : `, a member of batch #${n}`}`;
  const { blocking } = claimState(comments, n);
  if (blocking) return `codex-launch refused: #${n} has a live claim by ${blocking.owner}${blocking.url ? ` (${blocking.url})` : ""}`;
  const numbers = new Set(open.map((i) => Number(i.number)));
  if (!numbers.has(Number(n))) return `codex-launch refused: the open-issue list does not hold #${n}, so its dependencies and batch are unread`;
  const deps = openDeps(dependsOnIn(issue.body), numbers);
  if (deps.length) return `codex-launch refused: #${n} depends on ${deps.map((d) => `#${d}`).join(", ")}, still open`;
  const batch = batchHolders(open.filter((i) => !i.pull_request)).get(Number(n));
  if (batch) return `codex-launch refused: #${n} is a member of open batch #${batch}`;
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
  // One page per call, each one array: a `--paginate` that stops early would read as a shorter list.
  list: (p) => ["api", `repos/${REPO}/${p}`, "--jq", "[.[] | {number, body, labels, pull_request}]"],
  post: (n, body) => ["api", "-X", "POST", `repos/${REPO}/issues/${n}/comments`, "-f", `body=${body}`],
  addLabel: (n) => ["api", "-X", "POST", `repos/${REPO}/issues/${n}/labels`, "-f", "labels[]=claimed"],
  dropLabel: (n) => ["api", "-X", "DELETE", `repos/${REPO}/issues/${n}/labels/claimed`],
  exec: ({ env, base, brief }) => ["exec", "--cloud", "--env", env, "--json", targetBrief(base, brief)],
  board: () => ["tools/ci/status-board.mjs", "--codex-snapshot"],
};

const GATEWAY = "tools/env/codex-cloud-gateway.py";
const savedEnvId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}~asenvcfg_[a-z\d_-]+$/i;
const targetBrief = (base, brief) => `Target base branch: ${base}. Verify your checkout is based on origin/${base} before starting work, and use ${base} as the PR base.\n\n${brief}`;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** The default runner: spawnSync, no shell, stdout/stderr as text. */
export const spawnRun = (bin, args, env = process.env, timeout) => {
  const r = spawnSync(bin, args, { cwd: ROOT, env, timeout, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  // pid 0: the process never existed. A timeout or an output overflow also sets r.error, after it ran.
  return { status: r.error ? 127 : r.status, started: !(r.error && !r.pid), stdout: r.stdout || "", stderr: r.error ? String(r.error.message) : (r.stderr || "") };
};
// Recovery evidence only. Keep exact IDs even on a late failure or truncated output.
// Never choose between conflicting observations or infer a task URL from the stream.
export function threadIds(stdout) {
  const ids = new Set();
  for (const line of String(stdout || "").split(/\r?\n/)) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type === "thread.started" && typeof event.thread_id === "string"
      && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(event.thread_id)) ids.add(event.thread_id);
  }
  return [...ids];
}

// Local capability only. Never surface login output or run a first turn to test admission.
function cliPreflight(run, bin, env) {
  const help = run(bin, ["exec", "--help"], env, 5000);
  if (help?.status !== 0 || !["--cloud", "--env", "--json"].every((flag) =>
    String(help.stdout || "").split("\n").some((line) => line.trim().split(/\s+/)[0] === flag)))
    return "cannot confirm codex exec --cloud --env --json support";
  if (run(bin, ["login", "status"], env, 5000)?.status !== 0) return "cannot confirm Codex login";
  return null;
}

/** Parse gh output: one JSON document, or one per line (`--jq .[]` on a paginated list). */
export function parseJson(text) {
  const t = String(text || "").trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch { return t.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)); }
}
const asRows = (value) => Array.isArray(value) ? value : value == null ? [] : [value];
const firstLine = (s) => String(s || "").trim().split(/\r?\n/)[0].slice(0, 200);
class StepError extends Error {}
const OPEN = "issues?state=open";
/** Every open issue and PR, or a throw: a page that is no list is never read as an empty one. */
const readOpen = (gh) => getAll((p) => {
  const json = gh(calls.list(p), "read open issues");
  if (!Array.isArray(json)) throw new StepError("read open issues returned no list");
  return { json };
}, OPEN);
/** readOpen plus each `dependsOn:` number of `issue` that the list lacks and that does not read as closed: a short page
 *  looks like the last one, and a dependency is usually older than the issue that names it (#16557). */
const readOpenFor = (gh, issue) => {
  const open = readOpen(gh), listed = new Set(open.map((i) => Number(i.number)));
  for (const d of dependsOnIn(issue?.body).filter((x) => !listed.has(x)))
    if (gh(calls.issue(d), `read dependency #${d}`)?.state !== "closed") open.push({ number: d });
  return open;
};

const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const check = (ok, message) => { if (!ok) throw new StepError(message); };
const marker = (launch, task) => `parked ${launch} codex:${task}`;
export const parking = (n, launch) => `Park only. Read CODEX_THREAD_ID from your runtime. Through the Codex connector post exactly "${marker(launch, "<CODEX_THREAD_ID>")}" (substitute your runtime UUID) on https://github.com/${REPO}/issues/${n}. Stop without editing, claiming, pushing or launching anything.`;

// Require a single consistent identity across the entire response, including earlier JSONL events.
export function observed(text, gateway) {
  const ids = new Set();
  let proof = false;
  for (const line of String(text).split(/\r?\n/).filter(s => s.trim())) {
    let row;
    try { row = JSON.parse(line); } catch { return null; }
    if (!row || typeof row !== "object" || Array.isArray(row) || row.error || row.type === "turn.failed") return null;
    if (row.type === "error" || row.type === "thread.failed") return null;
    if (row.status && !["started", "completed"].includes(row.status)) return null;
    for (const key of ["thread_id", "task_id", "id"]) if (key in row) ids.add(row[key]);
    for (const key of ["thread", "task"]) if (key in row) ids.add(row[key]?.id);
    if ("url" in row) {
      if (row.url !== "https://chatgpt.com/local/" + taskIdOf(row.url)) return null;
      ids.add(taskIdOf(row.url));
    }
    if (row.type === "thread.started" && !row.thread_id) return null;
    if (gateway ? row.status === "started" && row.thread_id && row.url : row.type === "thread.started") proof = true;
  }
  const [task] = ids;
  return proof && ids.size === 1 && typeof task === "string" && id.test(task) ? task : null;
}

function session(repo, issue, launch, runtime, gh, log) {
  const by = "codex:" + runtime;
  const comments = n => asRows(gh(calls.comments(n), `read #${n} comments`));
  function authorize() {
    check(id.test(runtime), "missing runtime UUID");
    // Every Codex seat is read, not only the caller's, and an edited block may fence but never grant.
    const bus = comments(BUS_ISSUE).filter(c => byCodex(c) && busBlock(c)?.from.startsWith("codex:"));
    const at = c => busBlock(c).at;
    const seat = bus.filter(c => ["ACTIVE", "FALLBACK"].includes(busBlock(c).kind)).sort((a, b) => at(a) - at(b)).at(-1);
    check(seat, "no live Codex orchestrator");
    const holder = busBlock(seat).from;
    check(holder === by, `${holder} holds the newest Codex seat, not ${by}`);
    check(!isEdited(seat), "the Codex seat comment was edited");
    // GitHub's clock may lead this one: a HANDBACK stamped ahead of it still counts.
    const live = codexOrchestratorLive({ ...seat, created_at: new Date(Math.max(Date.now(), ...bus.map(at))).toISOString() }, bus);
    check(live.ok, `no live Codex orchestrator: ${live.evidence}`);
  }
  function current(...states) {
    const { ledger } = snapshot(repo);
    // A closed launch is readable only while no newer one holds the issue, and only where a caller names its state.
    const l = activeLaunch(ledger, issue) || ledger.launches.get(launch);
    check(l?.launch === launch && l.issue === issue && states.includes(l.state), "inactive launch or wrong state");
    return l;
  }
  function write(req) {
    const txn = randomUUID();
    const r = transact(repo, { issue, launch, by, ...req }, { txn });
    check(r.status === "written", `${r.status} ${launch} txn ${txn}: ${r.why}`);
  }
  function move(l, to, extra = {}) {
    write({ cmd: "move", rev: l.rev, to, ...extra });
  }
  function reserve(tip, budget, transport) {
    authorize();
    const view = snapshot(repo);
    check(id.test(launch) && tip && view.tip === tip, "missing or stale ledger snapshot");
    // Board already subtracted uncovered launches. transact compares the exact same tip.
    write({ cmd: "reserve", expectedTip: tip, admit: openLaunches(view.ledger).length + budget, transport });
    log(`reserved #${issue} launch ${launch}: it holds a slot until its PR is open or it is retired with evidence`);
  }
  const pending = pendingOwner(launch);
  const prefix = `https://github.com/${REPO}/issues/${issue}#issuecomment-`;
  function receipt(rows, task) {
    // The launch UUID is public: only the connector's comments count, so a stray one cannot stop a bind or a worker.
    const found = rows.filter(c => byCodex(c) && c.body?.startsWith("parked " + launch));
    const [c] = found, text = marker(launch, task);
    check(found.length === 1 && [text, withFooter(text, "codex")].includes(c.body) && !isEdited(c)
      && Number.isSafeInteger(c.id) && c.html_url === prefix + c.id, "missing or conflicting parked receipt");
    return c.html_url;
  }
  const real = (task, evidence) => withFooter(`claims #${issue} — codex:${task}\n\nLaunch ${launch}\n${evidence}`, "codex");
  function ownership(l) {
    const rows = comments(issue), state = claimState(rows, issue);
    const owner = "codex:" + l.task;
    check(l.evidence === receipt(rows, l.task) && state.blocking?.owner === owner && state.live.length === 1
      && rows.some(c => c.html_url === state.blocking.url && !isEdited(c) && c.body === real(l.task, l.evidence))
      && rows.some(c => c.body === releaseBody(issue, launch, l.evidence) && !isEdited(c)), "claim or receipt changed");
    check(current(l.state).rev === l.rev, "reservation changed");
  }
  function later(action, v, read) {
    const task = v["--task"];
    // done: the PR is open, and the worker keeps verifying before each push. retired: a retirement cut short before its releases.
    const closed = { verify: ["done"], retire: ["retired"] }[action] || [];
    let l = current("reserved", "claimed", "creating", "parked", "bound", "delivered", "frozen", ...closed);
    if (action !== "verify") authorize();
    if (action === "retire") {
      check(!task || task === l.task, "retirement task mismatch");
      const evidence = v["--evidence"];
      const c = comments(issue).find(x => x.html_url === evidence && x.html_url === prefix + x.id);
      check(c && !isEdited(c) && byCodex(c) && c.body.startsWith(`retire ${launch} `) &&
        /^(parked|never-started) \S+/.test(c.body.slice(8 + launch.length)), "need linked retirement evidence");
      check(l.state !== "delivered" || Date.parse(c.created_at) > Date.parse(l.at), "the evidence is older than the delivery: show that the task is parked now");
      if (l.state === "retired") check(l.evidence === evidence, "already retired on other evidence");
      else {
        if (l.state !== "frozen") move(l, "frozen", { why: evidence });
        move(current("frozen"), "retired", { evidence });
      }
      const live = claimState(comments(issue), issue).live;
      for (const owner of [pending, ...(l.task ? ["codex:" + l.task] : [])])
        if (live.some(x => x.owner === owner)) gh(calls.post(issue, `releases #${issue} — ${owner}\n\n${evidence}`), "release retired owner");
      // The label is a hint, not the claim: drop it only when nobody holds the issue, and never fail a finished retirement on it.
      if (!claimState(comments(issue), issue).live.length) {
        try { gh(calls.dropLabel(issue), `unlabel claimed on #${issue}`); } catch (e) { if (!(e instanceof StepError)) throw e; log(`codex-launch: ${e.message}`); }
      }
      return;
    }
    check(id.test(task) && (!l.task || l.task === task), "wrong task");
    if (action === "bind") {
      check(l.state === "creating", "not creating");
      if (l.transport === "cli") {
        const seen = observed(read(v["--receipt-file"]), false);
        if (!seen) {
          move(l, "frozen", { why: "ambiguous CLI receipt" });
          throw new StepError(`unverified CLI receipt: launch ${launch} is frozen; only retire with evidence ends it`);
        }
        check(seen === task, `the CLI receipt names ${seen}, not ${task}; nothing was written`);
      } else check(l.transport === "dot" || (l.transport === "gateway" && l.task === task), "unverified transport receipt");
      const rows = comments(issue), state = claimState(rows, issue);
      check(state.blocking?.owner === pending && state.live.length === 1 &&
        rows.some(c => !isEdited(c) && c.html_url === state.blocking.url && c.body === claimBody(issue, launch)), "pending owner changed");
      const evidence = receipt(rows, task);
      move(l, "parked", { task, evidence });
      l = current("parked");
      const body = real(task, evidence);
      gh(calls.post(issue, body), "receipt");
      const after = comments(issue), live = claimState(after, issue).live;
      check(live.length === 2 && live[0].owner === pending && live[1].owner === "codex:" + task &&
        after.some(c => c.body === body && c.html_url === live[1].url) && receipt(after, task) === evidence, "real claim not confirmed");
      current("parked");
      gh(calls.post(issue, releaseBody(issue, launch, evidence)), "pending release");
      ownership(l);
      move(l, "bound", { task });
      return;
    }
    check(l.task === task && (action === "verify" ? ["delivered", "done"] : ["bound"]).includes(l.state), "not deliverable");
    if (action === "verify") {
      check(runtime === task, "runtime identity mismatch");
      ownership(l);
      log("verified " + launch);
      return;
    }
    const target = gh(calls.issue(issue), "read issue");
    const why = launchRefusal({ admit: 1, issue: target, prs: asRows(gh(calls.prs(), "read open PRs")), open: readOpenFor(gh, target) });
    check(!why && target.number === issue, why || "issue mismatch");
    const brief = v["--brief-file"] ? read(v["--brief-file"]).trim() : defaultBrief(target);
    check(brief, "empty brief");
    ownership(l);
    move(l, "delivered", { task });
    try { ownership(current("delivered")); }
    catch (e) { throw new StepError(`${e.message}; the one delivery is spent and the brief was not printed: only retire with evidence ends launch ${launch}`); }
    log(`Only task ${task}. Before first edit and every push run node tools/ci/codex-launch.mjs verify --issue ${issue} --launch ${launch} --task ${task} and stop on failure.\n${brief}`);
  }
  return { reserve, current, move, write, later };
}

export function main(argv, { repo = ledgerRepo(), env = process.env, run = spawnRun, log = console.log, read = (f) => fs.readFileSync(f, "utf8"), uuid = randomUUID() } = {}) {
  const action = ["reserve", "bind", "verify", "deliver", "retire"].includes(argv[0]) ? argv[0] : "";
  if (action) argv = argv.slice(1);
  const a = parseArgs(argv);
  if (a.error) { log(`${a.error}\n${USAGE}`); return 1; }
  if (a.flags.has("--help") || a.flags.has("-h")) { log(USAGE); return 0; }
  const v = a.values, dry = a.flags.has("--dry-run");
  const GH = env.GH_BIN || "gh", CODEX = env.CODEX_BIN || "codex";
  const transport = v["--transport"];
  if (transport && transport !== "gateway" && transport !== "cli" && transport !== "dot") {
    log("codex-launch: --transport must be gateway, dot or cli"); return 1;
  }
  const dot = transport === "dot";
  const gateway = transport === "gateway" || (!transport && env.APEX_GATEWAY_HOST && !env.CODEX_BIN);
  const preflight = a.flags.has("--preflight");
  if (preflight && (gateway || dry || a.flags.has("--status"))) {
    log("codex-launch: --preflight requires CLI transport without --status or --dry-run"); return 1;
  }
  const cloudBin = "python3", launchWhat = "codex-cloud-gateway exec", listWhat = "codex-cloud-gateway list";
  const listArgs = [GATEWAY, "list", "--json", ...(v["--env"] ? ["--env", v["--env"]] : [])];
  const environmentId = v["--env"] || env.APEX_CODEX_CLOUD_ENV_ID;
  const n = v["--issue"];
  if (n != null && !/^\d{1,7}$/.test(n)) { log(`codex-launch: --issue ${n} is not an issue number\n${USAGE}`); return 1; }
  const step = (bin, args, what) => {
    const r = run(bin, args, env);
    if (r.status !== 0) throw new StepError(`${what} failed (exit ${r.status}): ${firstLine(r.stderr || r.stdout)}`);
    return r.stdout;
  };
  const jsonStep = (bin, args, what) => {
    const stdout = step(bin, args, what);
    try { return parseJson(stdout); } catch { throw new StepError(`${what} returned invalid JSON`); }
  };
  const gh = (args, what) => jsonStep(GH, args, what);

  if ((!action || action === "reserve") && (v["--launch"] || v["--task"] || v["--evidence"] || v["--receipt-file"])) return 1;
  if (action && (dry || preflight || a.flags.has("--status"))) return 1;
  if (action && action !== "reserve") {
    if (!Number(n) || !id.test(v["--launch"])) return 1;
    try {
      session(repo, Number(n), v["--launch"], env.CODEX_THREAD_ID, gh, log).later(action, v, read);
      return 0;
    } catch (e) { log("codex-launch stopped: " + e.message); return 3; }
  }
  if (dot && action !== "reserve") return 1;
  if (a.flags.has("--status")) {
    if (!gateway) { log("codex-launch: --status requires gateway transport"); return 1; }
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

  if ((!Number(n) && !preflight) || (!dot && !environmentId)) { log(USAGE); return 1; }
  if (!dot && !savedEnvId.test(environmentId)) {
    log("codex-launch: requires a saved Cloud environment ID (<accountUUID>~asenvcfg_...), not a ccarenv_ runtime ID");
    return 1;
  }
  const base = v["--base"] || DEPLOY;
  if (!gateway && !dot && !dry) {
    const home = codexHome(env);
    const failure = cliPreflight(run, CODEX, home ? { ...env, CODEX_HOME: home } : env);
    if (failure) { log(`codex-launch refused: ${failure}`); return 1; }
    log("CLI flags and local login detected. Environment access and admission unverified.");
    if (!action) {
      log("Nothing launched. To launch: reserve --transport cli (D-#14153).");
      return preflight ? 0 : 1;
    }
  }
  const execArgs = (brief) => [GATEWAY, "exec", "--env", environmentId, "--detach", "--json", "--prompt", targetBrief(base, brief)];
  const cap = admitArg(argv, env);
  if (v["--brief-file"]) { log("Use --brief-file with deliver only"); return 1; }

  if (dry) {
    if (!gateway) {
      log("# Preview only. No claim or receipt.");
      log(shellLine(CODEX, calls.exec({ env: environmentId, base, brief: parking(n, "<launch uuid>") })));
      return 0;
    }
    if (cap !== null) log(`# --admit ${cap}${cap > 0 ? ": may lower the board's number, never raise it" : " (would refuse)"}`);
    log(shellLine(process.execPath, calls.board()));
    for (const c of [calls.issue(n), calls.comments(n), calls.prs(), calls.list(`${OPEN}&per_page=100&page=1`), calls.post(n, claimBody(n, "<launch uuid>")), calls.comments(n), calls.addLabel(n)]) log(shellLine(GH, c));
    log("# gateway: the brief carries the target base; modern Cloud exec has no --branch or --attempts");
    log(shellLine(cloudBin, execArgs(parking(n, "<launch uuid>"))));
    log("# bind only after matching the parked receipt, then deliver once");
    log(`# if the launch provably never started, instead of both:\n${shellLine(GH, calls.dropLabel(n))}\n${shellLine(GH, calls.post(n, releaseBody(n, "<launch uuid>", failedWhy("<why>"))))}`);
    log("# if its outcome is unknown: no write, the claim stays");
    return 0;
  }

  const owner = pendingOwner(uuid);
  const gate = session(repo, Number(n), uuid, env.CODEX_THREAD_ID, gh, log);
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
    const board = step(process.execPath, calls.board(), "status-board.mjs");
    const admit = admitFromBoard(board);
    check(board.split(/\r?\n/).filter(line => line.startsWith("admit ")).length <= 1 && !(admit > 5), "ambiguous budget");
    if (!(admit > 0)) { log(launchRefusal({ admit })); return 1; }
    if (cap > admit) { log(`codex-launch refused: --admit ${cap} is above the board's admit ${admit}; it may lower that number, never raise it`); return 1; }
    const tip = /^ledger ([0-9a-f]{40})$/m.exec(board)?.[1];
    if (!tip) { log("codex-launch refused: the admission ledger is missing or unread; no Codex launch (status-board.mjs)"); return 1; }
    const issue = gh(calls.issue(n), `read #${n}`);
    const comments = gh(calls.comments(n), `read #${n} comments`) || [];
    const prs = gh(calls.prs(), "read open PRs") || [];
    const why = launchRefusal({ admit, issue, comments: asRows(comments), prs: asRows(prs), open: readOpenFor(gh, issue) });
    if (why) { log(why); return 1; }
    check(issue.number === Number(n), "issue mismatch");

    gate.reserve(tip, cap ?? admit, gateway ? "gateway" : transport || "cli");
    gate.current("reserved");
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

    gate.move(gate.current("reserved"), "claimed");
    gate.move(gate.current("claimed"), "creating");
    launching = true;
    gate.current("creating");
    const prompt = parking(n, uuid);
    if (!gateway) {
      log(dot ? prompt : shellLine(CODEX, calls.exec({ env: environmentId, base, brief: prompt })));
      return 0;
    }
    const r = run(cloudBin, execArgs(prompt), env);
    if (neverStarted(r, gateway) && !String(r.stdout || "").trim()) {
      launching = false;
      const err = `${launchWhat} exit ${r.status}: ${firstLine(r.stderr)}`;
      log(`codex-launch: ${err}`);
      release(failedWhy(err));
      return 3;
    }
    const url = taskUrlOf(r.stdout);
    // Printed before any write: a failed receipt must not lose the task.
    if (url) log(`codex task for #${n}: ${url}`);
    const task = observed(r.stdout, true);
    if (r.status !== 0 || !task || !url || receiptFailed(r.stdout)) {
      for (const observedId of threadIds(r.stdout)) log("observed thread " + observedId);
      gate.move(gate.current("creating"), "frozen", { why: "unknown gateway outcome" });
      log(`codex-launch: ${launchWhat} ${r.status !== 0 ? `exit ${r.status}: ${firstLine(r.stderr)}` : url ? "reported status failed" : "printed no task URL"}`);
      log(unknownLine(n, owner));
      return 3;
    }
    gate.write({ cmd: "observe", rev: gate.current("creating").rev, task });
    log(`Await parked receipt for launch ${uuid} task ${task}`);
    return 0;
  } catch (e) {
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
