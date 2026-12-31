#!/usr/bin/env node
// @doc Relay exact-head PR CI failures and cancellations to #7854, with a bounded catch-up sweep.
// @section runner
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { api, DEPLOY, quotaWaiter, REPO } from "./github-api.mjs";
import { getAll, labelsOf } from "./lib/gh-rows.mjs";
import { FOREIGN_HOSTS } from "./lib/host-token.mjs";
import { adoptedUnleased, handoffLease, leaseState } from "./lib/lease.mjs";
import { strictFlags } from "../lib/cli-args.mjs";

const INBOX = "issues/7854/comments";
const SWEEP_HOURS = 3;
const SWEEP_HEAD_LIMIT = 40;
const QUOTA_WAIT_BUDGET_MS = 2 * 60_000;
const RUN_PAGE_SIZE = 30;
const RED = new Set(["failure", "cancelled"]);
const SHA = /^[a-f0-9]{40}$/;
const OWNER = new RegExp(String.raw`^(${FOREIGN_HOSTS.join("|")}):[^:\s]+$`);
// Grok/DAD reads the bus for Cursor too.
const RELAY_NAMES = { codex: "Codex", antigravity: "Antigravity" };
const id = (value) => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
const usage = "usage: node tools/ci/pr-ci-relay.mjs (--run <id> [--attempt <n>] | --sweep) [--apply]\n  Dry run unless --apply is set by the repository workflow. Sweep covers the last three hours on up to 40 live non-Claude PR heads.";

// Share one wait budget for all relay reads, leaving time in the eight-minute job for delivery.
function githubReader({ request = api, quotaWait = quotaWaiter({ capMs: QUOTA_WAIT_BUDGET_MS, log: console.error }) } = {}) {
  return (path, opts) => {
    const options = opts?.method === "POST" ? opts : { ...opts, deferRateLimit: true, quotaWait };
    const { json, error } = request(path, options);
    if (error || json == null) throw new Error(`${path}: ${error || "GitHub did not return JSON"}`);
    return json;
  };
}

function pages(get, path) {
  return getAll((p) => ({ json: get(p) }), path, { maxPages: Infinity, pick: (rows) => {
    if (!Array.isArray(rows)) throw new Error(`${path}: GitHub did not return a list`);
    return rows;
  } });
}

const isCI = (run) => run?.name === "CI" && run.path === ".github/workflows/ci.yml"
  && run.event === "pull_request" && run.repository?.full_name === REPO;
const isRed = (run) => isCI(run) && run.status === "completed" && RED.has(run.conclusion)
  && id(run.id) && id(run.run_attempt) && SHA.test(run.head_sha);

function currentPull(run, pr) {
  return id(pr?.number) && pr.state === "open" && pr.base?.ref === DEPLOY && pr.base.repo?.full_name === REPO
    && pr.head?.sha === run.head_sha && pr.head.ref === run.head_branch
    && typeof run.head_repository?.full_name === "string" && pr.head.repo?.full_name === run.head_repository.full_name;
}

function recipient(pr, at, comments) {
  const { owner, until } = handoffLease(pr.body);
  const host = OWNER.exec(owner)?.[1];
  const handoff = /```handoff\r?\n([\s\S]*?)```/.exec(pr.body || "");
  const head = handoff && /^head:[ \t]*([a-f0-9]{40})[ \t]*\r?$/m.exec(handoff[1])?.[1];
  const labels = labelsOf(pr);
  if (!host || !SHA.test(pr.head?.sha) || head !== pr.head.sha || labels.includes("hold") || labels.includes("needs-owner")) return null;
  if (leaseState({ owner, until, labels, comments, number: pr.number }, at) !== "live"
      || adoptedUnleased(pr.body, comments, pr.number)) return null;
  return { owner, name: RELAY_NAMES[host] || "Grok/DAD" };
}

function headRuns(get, sha) {
  const result = get(`actions/workflows/ci.yml/runs?head_sha=${sha}&event=pull_request&per_page=${RUN_PAGE_SIZE}`);
  if (!Array.isArray(result?.workflow_runs)) throw new Error(`GitHub did not return CI runs for ${sha}`);
  return result.workflow_runs;
}

const prNumbers = (run) => [...new Set((run.pull_requests || []).map((pr) => pr?.number).filter(id).map(Number))];
const markerFor = (run) => `<!-- pr-ci-relay:${run.id}:${run.run_attempt} -->`;
const recorded = (rows, marker) => rows.some((comment) => comment.user?.login === "github-actions[bot]"
  && comment.body?.split(/\r?\n/).includes(marker));

// One inbox read per relay() call, taken only when a candidate first needs it (#9369).
function inboxReader(get) {
  let rows = null;
  return () => (rows ??= pages(get, INBOX));
}

function deliver({ get, runId, attempt, apply, clock, inbox = inboxReader(get) }) {
  const runPath = `actions/runs/${runId}`;
  const run = get(runPath);
  const skip = (reason) => ({ run: runId, action: "skip", reason });
  if (!isRed(run) || Number(run.id) !== runId || (attempt != null && Number(run.run_attempt) !== attempt)) {
    return skip("not the requested completed PR CI failure or cancellation");
  }
  const numbers = prNumbers(run);
  // An event without an associated PR is indeterminate, including some fork events.
  if (numbers.length !== 1) return skip("no unique associated PR");
  const [number] = numbers;
  const prPath = `pulls/${number}`;
  const readHistory = () => pages(get, `issues/${number}/comments`);
  const getRecipient = (pr, comments) => {
    if (Number(pr?.number) !== number || !currentPull(run, pr)) return null;
    const history = comments ?? readHistory();
    return recipient(pr, clock(), history);
  };
  const target = getRecipient(get(prPath));
  if (!target) return skip("PR head or live lease no longer matches");

  // A newer same-head run (for example a ready flip) can cancel a draft run by design.
  const superseded = () => run.conclusion === "cancelled" && headRuns(get, run.head_sha).some((other) =>
    isCI(other) && other.head_sha === run.head_sha && Number(other.id) > runId && prNumbers(other).includes(number));
  if (superseded()) return skip("newer CI on the same PR head superseded the cancellation");
  const marker = markerFor(run);
  if (recorded(inbox(), marker)) return skip("receipt already posted");

  const body = `GitHub Actions → ${target.name}: PR CI relay for #${number}\n\n`
    + `- Head: \`${run.head_sha}\`\n- Verdict: **${run.conclusion}** (attempt ${run.run_attempt})\n`
    + `- Run: https://github.com/${REPO}/actions/runs/${runId}\n\n${marker}`;
  if (!apply) return { run: runId, action: "would-post", body };

  const fresh = get(runPath);
  if (!isRed(fresh) || fresh.id !== run.id || fresh.run_attempt !== run.run_attempt || fresh.conclusion !== run.conclusion
      || fresh.head_sha !== run.head_sha || prNumbers(fresh).join() !== String(number)) return skip("CI run changed before posting");
  if (superseded()) return skip("CI cancellation superseded before posting");
  const history = readHistory();
  if (getRecipient(get(prPath), history)?.owner !== target.owner) return skip("PR head or live lease changed before posting");
  // An ambiguous POST is reconciled by the next sweep's marker check, never by transport-level POST retries.
  const comment = get(INBOX, { method: "POST", retries: [], body: { body } });
  if (!id(comment?.id)) throw new Error(`run ${runId}: GitHub did not confirm the new comment`);
  return { run: runId, action: "posted", comment: comment.id, body };
}

export function relay({ runId, attempt, sweep = false, apply = false, transport, get = githubReader(transport), clock = Date.now }) {
  const inbox = inboxReader(get);
  if (!sweep) return [deliver({ get, runId, attempt, apply, clock, inbox })];
  const at = clock();
  const cutoff = at - SWEEP_HOURS * 3600_000;
  const heads = new Set(pages(get, `pulls?state=open&base=${encodeURIComponent(DEPLOY)}`)
    .filter((pr) => recipient(pr, at)).map((pr) => pr.head.sha));
  if (heads.size > SWEEP_HEAD_LIMIT) throw new Error(`catch-up has more than ${SWEEP_HEAD_LIMIT} eligible heads`);
  const candidates = new Map();
  for (const sha of heads) {
    for (const run of headRuns(get, sha)) {
      const updated = Date.parse(run.updated_at);
      if (isRed(run) && run.head_sha === sha && updated >= cutoff && updated <= at) candidates.set(Number(run.id), Number(run.run_attempt));
    }
  }
  return [...candidates].sort(([a], [b]) => a - b)
    .map(([runId, attempt]) => deliver({ get, runId, attempt, apply, clock, inbox }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const args = process.argv.slice(2);
  const flags = strictFlags(args, ["--run", "--attempt", "--sweep", "--apply"], usage);
  const runId = flags.flag("--run"), attempt = flags.flag("--attempt"), sweep = flags.has("--sweep");
  const apply = args.includes("--apply");
  if (args.some((arg) => /^--(?:sweep|apply)=/.test(arg))
      || (sweep ? flags.has("--run") || flags.has("--attempt") : !id(runId)) || (flags.has("--attempt") && !id(attempt))) {
    console.error(usage);
    process.exitCode = 2;
  } else if (apply && (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_REPOSITORY !== REPO || !process.env.GH_TOKEN)) {
    console.error("pr-ci-relay: --apply requires the repository workflow's GitHub token");
    process.exitCode = 2;
  } else {
    try {
      const results = relay({ runId: Number(runId), attempt: attempt == null ? null : Number(attempt), sweep, apply });
      console.log(JSON.stringify(results, null, 2));
    } catch (error) {
      console.error(`pr-ci-relay: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
