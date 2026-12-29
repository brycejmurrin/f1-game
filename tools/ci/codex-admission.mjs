#!/usr/bin/env node
// codex-admission.mjs — the Codex admission ledger (#14153): one fast-forward-only git branch that records every launch
// reservation, so two launchers cannot both take the last slot and an unknown outcome keeps its slot.
// @doc Codex admission ledger: reserve a launch slot, move or retire it, on a fast-forward-only git branch.
// @section runner
//
//   node tools/ci/codex-admission.mjs status  [--issue <n>] [--txn <id>] [--json]
//   node tools/ci/codex-admission.mjs init    --by <owner>
//   node tools/ci/codex-admission.mjs reserve --by <owner> --issue <n> --admit <N> [--launch <uuid>]
//   node tools/ci/codex-admission.mjs move    --by <owner> --issue <n> --launch <uuid> --to <state> [--rev <k>]
//                                             [--task <id>] [--pr <n>] [--evidence <url>] [--why <text>]
//   Every command takes --remote <name|path> (default origin).
//
// Initialization belongs to the authorized primary after integration and ruleset verification.
//
// THE LEDGER is `ledger.jsonl` on the orphan branch `claude/codex-admission-ledger`: one event per line, one commit per event,
// state = the fold of the lines. A write is a plain `git push` of a child of the tip that was read. Git refuses a push
// that is not a fast-forward, so of two writers from one tip one wins; the other reads the new tip and decides again.
// It uses objects only: the checkout, its index, branches, tags and FETCH_HEAD are never touched. (After a push to a
// named remote git itself moves refs/remotes/<remote>/claude/codex-admission-ledger.)
//   * .githooks/pre-push exempts exactly this ref from the foreign-author window (#15024): another session's ledger commit
//     is expected there. Its deletion and rewrite guards still apply.
//   * The `claude/` prefix is deliberate: agent containers may push claude/* only. gpu-census.yml, the one workflow on
//     claude/** pushes, filters on a file the ledger never holds.
//   * A missing branch is refused, never read as "no reservations"; only `init` creates it. An unreadable one is an error.
//   * After a push that failed, the branch is read again and searched for this run's transaction id. Found: it landed.
//     Absent on a moved tip: it never can land (its parent is not the tip), so the run decides again. Neither, or the
//     branch is gone: UNKNOWN, exit 3, and `status --txn <id>` answers later.
//   * A plain push also CREATES a missing ref, so a branch deleted between the read and the push comes back without the
//     events written in between. The run that recreates it reports UNKNOWN; nothing here can prevent it. The server does:
//     ruleset 30483240 refuses deletion and history rewrites of this one ref, with no bypass actor.
//
// STATES: reserved → claimed → creating → parked → bound → delivered → done. Any of them but done may become frozen;
// only frozen → retired leaves that. A launch holds its slot until it is done (its PR is open) or retired; there is no timer.
//   * `creating` is written before the task is created. A repeated move is refused, so a caller that crashed there cannot
//     create a second task: only the run that got exit 0 may act.
//   * parked, bound and delivered name the task (`--task`), and it must stay the same one. done names the PR. frozen says
//     why. retired links the evidence, a comment on that issue.
//   * A message is judged by its launch UUID first: unless that is the issue's active launch, it changes nothing and is
//     kept as a `note` event (the audit log); a UUID that was never reserved is refused without one. `--rev` is an optional extra check; an equal revision proves nothing alone.
//   * A launch UUID is used once, ever.
//
// `--admit N` of reserve is the board's number BEFORE open Codex reservations are subtracted: open < N admits.
// Exit: 0 written (or printed), 1 refused / usage, 3 a git error or an unknown outcome.
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { gitRun, ROOT } from "../lib/git-run.mjs";
import { CliArgError, makeFlags } from "../lib/cli-args.mjs";
import { REPO } from "./github-api.mjs";

export const LEDGER_BRANCH = "claude/codex-admission-ledger";
export const LEDGER_FILE = "ledger.jsonl";
const REF = `refs/heads/${LEDGER_BRANCH}`;
const STEPS = ["reserved", "claimed", "creating", "parked", "bound", "delivered", "done"];
export const STATES = [...STEPS, "frozen", "retired"];
const NEEDS_TASK = ["parked", "bound", "delivered"];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const evidenceRe = (n) => new RegExp(`^https://github\\.com/${REPO}/issues/${n}#issuecomment-\\d+$`);

export const USAGE = `usage: node tools/ci/codex-admission.mjs status [--issue <n>] [--txn <id>] [--json]
       node tools/ci/codex-admission.mjs init --by <owner>
       node tools/ci/codex-admission.mjs reserve --by <owner> --issue <n> --admit <N> [--launch <uuid>]
       node tools/ci/codex-admission.mjs move --by <owner> --issue <n> --launch <uuid> --to <${STATES.slice(1).join("|")}>
            [--rev <k>] [--task <id>] [--pr <n>] [--evidence <issue comment url>] [--why <text>]
       every command: [--remote <name|path>]`;

/** Does this launch still hold a slot? Pure. */
export const isOpen = (l) => l.state !== "done" && l.state !== "retired";
export const openLaunches = (ledger) => [...ledger.launches.values()].filter(isOpen);
/** The one launch that may speak for issue n, else null. Pure. */
export const activeLaunch = (ledger, n) => openLaunches(ledger).find((l) => l.issue === n) || null;
/** May a launch go from one state to the other? Pure. */
export const canMove = (from, to) => {
  if (to === "frozen") return from !== "frozen" && isOpen({ state: from });
  if (to === "retired") return from === "frozen";
  const i = STEPS.indexOf(from);
  return i >= 0 && STEPS[i + 1] === to;
};

/** Ledger text → { launches, notes, txns }. Throws on anything this file would not have written. Pure. */
export function fold(text) {
  const launches = new Map(), notes = [], txns = new Map();
  const bad = (i, why) => { throw new Error(`${LEDGER_FILE} line ${i + 1}: ${why}`); };
  const lines = String(text).replace(/\n$/, "").split("\n");
  lines.forEach((line, i) => {
    let e;
    try { e = JSON.parse(line); } catch { bad(i, "not JSON"); }
    if (!e?.txn || txns.has(e.txn)) bad(i, "missing or repeated txn");
    if ((i === 0) !== (e.type === "init")) bad(i, "init must be the first line, once");
    txns.set(e.txn, e);
    if (e.type === "init") { if (e.v !== 1) bad(i, `unknown version ${e.v}`); return; }
    if (e.type === "note") { if (!launches.has(e.launch)) bad(i, "note for an unknown launch"); notes.push(e); return; }
    if (e.type === "reserve") {
      if (!UUID.test(e.launch) || !Number.isInteger(e.issue)) bad(i, "bad reservation");
      if (launches.has(e.launch)) bad(i, `launch ${e.launch} reserved twice`);
      if (activeLaunch({ launches }, e.issue)) bad(i, `#${e.issue} has two open launches`);
      launches.set(e.launch, { launch: e.launch, issue: e.issue, state: "reserved", transport: e.transport, rev: 1, by: e.by, at: e.at });
      return;
    }
    const l = launches.get(e.launch);
    if (e.type === "observe" && l?.state === "creating" && l.issue === e.issue && !l.task && UUID.test(e.task)) {
      l.task = e.task;
      l.rev++;
      return;
    }
    if (e.type !== "move" || !l) bad(i, `unknown event ${e.type} for ${e.launch}`);
    if (l.issue !== e.issue || !canMove(l.state, e.to)) bad(i, `illegal move ${l.state} → ${e.to}`);
    Object.assign(l, { state: e.to, rev: l.rev + 1, by: e.by, at: e.at });
    for (const k of ["task", "pr", "evidence", "why"]) if (e[k] != null) l[k] = e[k];
  });
  return { launches, notes, txns };
}

/** What a request does to this ledger: { event } to append, or { refuse, note? } (note: also log the message). Pure. */
export function decide(ledger, req) {
  const { cmd, issue, launch } = req;
  const no = (refuse, note = false) => ({ refuse, note });
  if (cmd === "init") return no(`${LEDGER_BRANCH} already exists`);
  if (cmd === "reserve") {
    if (ledger.launches.has(launch)) return no(`launch ${launch} was already used; a launch UUID is used once`);
    const holder = activeLaunch(ledger, issue);
    if (holder) return no(`#${issue} is held by launch ${holder.launch} (${holder.state})`);
    const used = openLaunches(ledger).length;
    if (used >= req.admit) return no(`no slot: ${used} open reservation${used === 1 ? "" : "s"}, admit ${req.admit}`);
    return { event: { type: "reserve", issue, launch, admit: req.admit, ...(req.transport && { transport: req.transport }) } };
  }
  const l = ledger.launches.get(launch);
  if (!l) return no(`launch ${launch} was never reserved`);
  // Identity before everything else, the revision included.
  if (l.issue !== issue || !isOpen(l)) {
    const now = activeLaunch(ledger, issue);
    return no(`launch ${launch} (#${l.issue}, ${l.state}) is not the active launch of #${issue}${now ? ` (${now.launch} is)` : ""}`, true);
  }
  const { to, task } = req;
  if (task) {
    if (l.task && l.task !== task) return no(`launch ${launch} has task ${l.task}, not ${task}`, true);
    // A task also belongs to the launch whose late receipt named it, when that launch never recorded another.
    const late = ledger.notes.filter((e) => e.task === task).map((e) => ledger.launches.get(e.launch)).filter((x) => !x.task);
    const other = [...ledger.launches.values()].find((x) => x !== l && (x.task === task || late.includes(x)));
    if (other) return no(`task ${task} belongs to launch ${other.launch}`, true);
  }
  if (req.rev != null && req.rev !== l.rev) return no(`launch ${launch} is at revision ${l.rev}, not ${req.rev}`);
  if (cmd === "observe") return l.state === "creating" && !l.task && UUID.test(task)
    ? { event: { type: "observe", issue, launch, task } } : no("unexpected observation", true);
  // A receipt that reaches a frozen launch is evidence for whoever retires it: logged, never applied.
  if (!canMove(l.state, to)) return no(`launch ${launch} is ${l.state}; it cannot become ${to}`, l.state === "frozen" && !!task);
  const event = { type: "move", issue, launch, to };
  for (const k of ["task", "pr", "evidence", "why"]) if (req[k] != null) event[k] = req[k];
  return { event };
}

const FLAGS = {
  status: ["--issue", "--txn"], init: ["--by"], reserve: ["--by", "--issue", "--admit", "--launch"],
  move: ["--by", "--issue", "--launch", "--to", "--rev", "--task", "--pr", "--evidence", "--why"],
};
/** argv → a request, or { error }. Pure but for the default launch UUID. */
export function parseRequest(argv) {
  const cmd = argv[0], error = (m) => ({ error: `codex-admission: ${m}` });
  if (!Object.hasOwn(FLAGS, cmd ?? "")) return error(cmd ? `unknown command ${cmd}` : "no command");
  const v = {}, req = { cmd, remote: "origin" }, args = argv.slice(1), names = ["--remote", ...FLAGS[cmd]];
  const known = cmd === "status" ? [...names, "--json"] : names;
  let f;
  try { f = makeFlags(args, known); } catch (e) { if (!(e instanceof CliArgError)) throw e; return error(`${cmd}: ${e.message}`); }
  const stray = args.find((a, i) => !a.startsWith("--") && !names.includes(args[i - 1]));
  if (stray !== undefined) return error(`unexpected argument ${stray}`);
  for (const k of names) {
    if (!f.has(k)) continue;
    v[k.slice(2)] = f.flag(k, null);
    if (v[k.slice(2)] == null) return error(`${k} needs a value`);
  }
  if (cmd === "status" && f.has("--json")) req.json = true;
  if (v.remote) req.remote = v.remote;
  for (const k of ["issue", "admit", "pr", "rev"]) {
    if (v[k] == null) continue;
    if (!/^\d{1,7}$/.test(v[k])) return error(`--${k} ${v[k]} is not a number`);
    req[k] = Number(v[k]);
  }
  for (const k of ["by", "launch", "to", "task", "evidence", "why", "txn"]) if (v[k] != null) req[k] = v[k];
  if (cmd === "status") return req;
  if (!/^[a-z][a-z-]*:\S+$/.test(req.by || "")) return error("--by must be <host>:<id>");
  if (cmd === "init") return req;
  if (!req.issue) return error("--issue is required");
  if (cmd === "reserve") { if (req.admit == null) return error("--admit is required"); req.launch ??= randomUUID(); }
  if (!UUID.test(req.launch || "")) return error("--launch must be a lower-case UUID");
  if (cmd === "reserve") return req;
  if (!STATES.slice(1).includes(req.to)) return error(`--to must be one of ${STATES.slice(1).join(", ")}`);
  if (req.task && !/^[\w-]{1,100}$/.test(req.task)) return error("--task is not a task id");
  if (NEEDS_TASK.includes(req.to) && !req.task) return error(`--to ${req.to} needs --task`);
  if (req.to === "done" && !req.pr) return error("--to done needs --pr");
  if (req.to === "frozen" && !req.why) return error("--to frozen needs --why");
  if (req.to === "retired" && !evidenceRe(req.issue).test(req.evidence || "")) return error(`--to retired needs --evidence: a comment on #${req.issue} that shows the task is parked or never started`);
  return req;
}

/** A git call that failed before anything was sent. */
class GitError extends Error {}
const errLine = (s) => String(s || "").trim().split("\n").filter((l) => /BLOCKED|rejected|fatal|error/i.test(l))[0]?.trim().slice(0, 300) || "no message";
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const TRIES = 12, SAME_TIP_TRIES = 3, READ_TRIES = 3, TIMEOUT = 60_000;

/** The ledger branch on one remote, through the objects of the repository at `cwd`. */
export function ledgerRepo({ cwd = ROOT, remote = "origin" } = {}) {
  const git = (args, opts = {}) => gitRun(args, { cwd, timeout: TIMEOUT, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, ...opts });
  const must = (args, opts) => {
    const r = git(args, opts);
    if (r.code !== 0) throw new GitError(`git ${args[0]} failed: ${errLine(r.err)}`);
    return r.out;
  };
  return {
    /** The remote tip's sha, or null when the branch does not exist. A failed read throws. */
    tip() {
      const row = must(["ls-remote", remote, REF]).split("\n").map((l) => l.split("\t")).find(([, ref]) => ref === REF);
      return row ? row[0] : null;
    },
    text(sha) {
      if (git(["cat-file", "-e", `${sha}^{commit}`]).code !== 0) must(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", remote, sha]);
      return must(["cat-file", "blob", `${sha}:${LEDGER_FILE}`], { trim: false });
    },
    commit(parent, text, subject) {
      const blob = must(["hash-object", "-w", "--stdin"], { input: text });
      const tree = must(["mktree"], { input: `100644 blob ${blob}\t${LEDGER_FILE}\n` });
      return must(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", subject]);
    },
    /** A plain push: never forced, and the pre-push hook runs. */
    push(sha) {
      const r = git(["push", "--porcelain", remote, `${sha}:${REF}`]);
      // Porcelain marks a ref the push created with "*" (git-push, OUTPUT).
      return { ok: r.code === 0, created: /^\*\t/m.test(r.out), why: errLine(`${r.err}\n${r.out}`) };
    },
  };
}

export function snapshot(repo = ledgerRepo()) {
  const tip = repo.tip();
  if (!tip) throw new Error("missing admission ledger");
  const ledger = fold(repo.text(tip));
  if (repo.tip() !== tip) throw new Error("stale admission ledger");
  return { tip, ledger };
}

const subjectOf = (e) => `codex-admission: ${e.type === "move" ? e.to : e.type}${e.issue ? ` #${e.issue} ${e.launch}` : ""}`;

/** Write one request. → { status: "written"|"refused"|"unknown", ledger?, event?, why?, tip? }. `txn` names this run and
 *  nothing else, so finding it on the branch proves this run's push landed. */
export function transact(repo, req, { txn = randomUUID(), now = () => new Date().toISOString(), sleep = nap } = {}) {
  let sent = false, parent = null, same = 0, why = "";
  for (let i = 0; i < TRIES; i++) {
    let tip, text;
    for (let k = 1; ; k++) {
      try { tip = repo.tip(); text = tip && repo.text(tip); break; }
      catch (e) {
        if (!(e instanceof GitError)) throw e;
        if (k < READ_TRIES) { sleep(200 * k); continue; }
        if (sent) return { status: "unknown", why: `${why}; then ${e.message}` };
        throw e;
      }
    }
    if (sent && parent && !tip) return { status: "unknown", why: `the ${LEDGER_BRANCH} branch is gone after a push (${why})` };
    const ledger = text == null ? null : fold(text);
    const mine = ledger?.txns.get(txn);
    if (mine) return mine.type === "note" ? { status: "refused", why: mine.reason, noted: true, ledger, tip } : { status: "written", event: mine, ledger, tip };
    if (req.expectedTip && tip !== req.expectedTip) return { status: "refused", why: "ledger changed since admission read" };
    if (sent && tip === parent && ++same >= SAME_TIP_TRIES) return { status: "unknown", why };
    if (sent && tip !== parent) same = 0;

    let event;
    if (!ledger) {
      if (req.cmd !== "init") return { status: "refused", why: `no ${LEDGER_BRANCH} branch on the remote; a missing ledger is not an empty one` };
      event = { type: "init", v: 1 };
    } else {
      const d = decide(ledger, req);
      if (d.refuse && !d.note) return { status: "refused", why: d.refuse };
      event = d.event || { type: "note", issue: req.issue, launch: req.launch, to: req.to, ...(req.task ? { task: req.task } : {}), reason: d.refuse };
    }
    event = { txn, at: now(), by: req.by, ...event };
    const next = `${text ?? ""}${JSON.stringify(event)}\n`;
    const after = fold(next); // never publish a ledger this file cannot read back
    const sha = repo.commit(tip, next, subjectOf(event));
    sent = true; parent = tip;
    const r = repo.push(sha);
    if (r.ok && parent && r.created) return { status: "unknown", why: `the ${LEDGER_BRANCH} branch had been deleted and this push recreated it from ${parent.slice(0, 9)}; later events may be lost, so compare the ledger with the issues` };
    if (r.ok) return event.type === "note" ? { status: "refused", why: event.reason, noted: true, ledger: after, tip: sha } : { status: "written", event, ledger: after, tip: sha };
    why = r.why;
    sleep(50 + Math.floor(Math.random() * 100 * (i + 1)));
  }
  return { status: "unknown", why };
}

const row = (l) => `#${l.issue} ${l.launch} ${l.state} rev ${l.rev}${l.task ? ` task ${l.task}` : ""}${l.pr ? ` PR #${l.pr}` : ""} (${l.by} ${l.at})`;

export function main(argv, { cwd = ROOT, log = console.log, sleep = nap } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  const req = parseRequest(argv);
  if (req.error) { log(`${req.error}\n${USAGE}`); return 1; }
  const repo = ledgerRepo({ cwd, remote: req.remote }), txn = randomUUID();
  try {
    if (req.cmd === "status") {
      const tip = repo.tip();
      if (!tip) { log(`codex-admission refused: no ${LEDGER_BRANCH} branch on the remote; a missing ledger is not an empty one`); return 1; }
      const ledger = fold(repo.text(tip));
      if (req.txn) {
        const e = ledger.txns.get(req.txn);
        log(e ? `landed: ${JSON.stringify(e)}` : `not on the branch at ${tip.slice(0, 9)}: ${req.txn}`);
        return e ? 0 : 1;
      }
      const mine = (x) => req.issue == null || x.issue === req.issue;
      const launches = [...ledger.launches.values()].filter(mine), notes = ledger.notes.filter(mine);
      if (req.json) { log(JSON.stringify({ tip, open: openLaunches(ledger).length, launches, notes }, null, 1)); return 0; }
      for (const l of launches) log(row(l));
      for (const e of notes) log(`note #${e.issue} ${e.launch} ${e.to}${e.task ? ` task ${e.task}` : ""}: ${e.reason} (${e.by} ${e.at})`);
      log(`= codex-admission status: ${openLaunches(ledger).length} open at ${tip.slice(0, 9)}`);
      return 0;
    }
    const r = transact(repo, req, { txn, sleep });
    if (r.status === "refused") { log(`codex-admission refused: ${r.why}${r.noted ? " (logged)" : ""}`); return 1; }
    if (r.status === "unknown") {
      log(`codex-admission: UNKNOWN outcome: ${r.why}. Do not act on it; read it later: node tools/ci/codex-admission.mjs status --txn ${txn}${req.launch ? ` (launch ${req.launch})` : ""}`);
      return 3;
    }
    log(req.cmd === "init" ? `created ${LEDGER_BRANCH} at ${r.tip.slice(0, 9)}` : row(r.ledger.launches.get(req.launch)));
    return 0;
  } catch (e) {
    log(`codex-admission: ${e.message}`);
    return 3;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
