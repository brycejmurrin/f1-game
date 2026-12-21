// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// auto-sync.test.mjs — CI auto-sync of `land` PRs on a real needs-sync verdict (#13303, D-090): scope, verdict → act,
// sync-pr outcome → act, the push side's bundle check, and the workflow's trust split.
import "../helpers/git-fixture-env.mjs";
import test from "node:test";
import { initRepo } from "../helpers/git-fixture-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";
import {
  scopeOf, actFor, planRows, newestMark, issueComments, syncMatrix, syncOutcome, conflictPaths, checkSynced, commentBody,
  summaryLine, parseArgs, resolvePlanPath, LABEL, MARK, AUTO_SYNC_NAME, MAX_SYNCS, MAX_SYNC_COMMITS, cmdPlan, pushSynced,
} from "../../tools/ci/auto-sync.mjs";

const NOW = Date.parse("2026-12-17T20:00:00Z");
const H = "a".repeat(40), H2 = "b".repeat(40);
const LANDING = "```handoff\nhead: aaaaaaa\nnext: GitHub lands it\nowner: landing cloud:session_x until 2026-12-17T21:00:00Z\n```";
const pull = (o = {}) => ({
  number: 7, state: "open", draft: false, labels: [{ name: "land" }], auto_merge: null, body: LANDING,
  head: { sha: H, ref: "claude/x", repo: { full_name: "brycejmurrin/f1-game" } }, base: { ref: "claude/f1-game-project-26h3ng" }, ...o,
});

test("scope: a shipped land PR (owner landing) is in scope", () => {
  assert.equal(scopeOf(pull(), { now: NOW }).ok, true);
});

test("scope skips hold, draft, no land, a train PR, a fork, armed and a car of an open train", () => {
  const cases = [
    [pull({ labels: [{ name: "land" }, { name: "hold" }] }), "hold"],
    [pull({ draft: true }), "draft"],
    [pull({ labels: [] }), "no land label"],
    [pull({ head: { sha: H, ref: "train/123", repo: { full_name: "brycejmurrin/f1-game" } } }), "a train PR"],
    [pull({ head: { sha: H, ref: "x", repo: { full_name: "someone/fork" } } }), "a fork head"],
    [pull({ auto_merge: { merge_method: "merge" } }), "armed"],
    [pull({ state: "closed" }), "not open"],
  ];
  for (const [p, why] of cases) assert.deepEqual(scopeOf(p, { now: NOW }), { ok: false, why }, why);
  assert.deepEqual(scopeOf(pull(), { now: NOW, trainCarIds: new Set([`7@${H}`]) }), { ok: false, why: "a car of an open train" });
  assert.equal(scopeOf(pull(), { now: NOW, trainCarIds: new Set([`7@${H2}`]) }).ok, true, "a car at an older head is no car now");
});

test("scope skips a live owner; a lapsed or released lease is gone; an unsettled cloud lease is skipped (fail safe)", () => {
  const body = (owner) => `\`\`\`handoff\nhead: x\nowner: ${owner}\n\`\`\``;
  const live = scopeOf(pull({ body: body("cloud:session_y until 2026-12-17T22:00:00Z") }), { now: NOW });
  assert.equal(live.ok, false);
  assert.match(live.why, /^owner live/);
  assert.equal(scopeOf(pull({ body: body("released cloud:session_y") }), { now: NOW }).ok, true);
  assert.equal(scopeOf(pull({ body: body("none") }), { now: NOW }).ok, true);
  assert.equal(scopeOf(pull({ body: "no handoff block" }), { now: NOW }).ok, true, "no owner line: nobody holds it");
  const unsettled = scopeOf(pull({ body: body("cloud:session_y until 2026-12-17T10:00:00Z") }), { now: NOW });
  assert.equal(unsettled.ok, false, "a lapsed cloud lease needs get_session, which CI lacks");
  assert.match(unsettled.why, /unsettled/);
  assert.equal(scopeOf(pull({ body: body("codex:t1 until 2026-12-17T10:00:00Z") }), { now: NOW }).ok, true, "a lapsed non-cloud lease is gone");
});

test("verdict → act: sync verdicts sync, tip-red waits, no clears only a labelled PR, undecided does nothing", () => {
  const inScope = { inScope: true, head: H };
  for (const v of ["conflict", "union-conflict", "github-dirty", "stale-red", "retest-refused", "gate-refused", "tip-crossed"])
    assert.equal(actFor({ ok: true, verdict: v }, inScope).act, "sync", v);
  assert.equal(actFor({ ok: true, verdict: "tip-red" }, inScope).act, "wait");
  assert.equal(actFor({ ok: true, verdict: "no" }, inScope).act, "none", "a merely-behind PR is never touched");
  assert.equal(actFor({ ok: true, verdict: "no" }, { ...inScope, labelled: true }).act, "clear");
  assert.equal(actFor({ ok: false, error: "fetch" }, inScope).act, "unknown");
  assert.deepEqual(actFor({ ok: true, verdict: "conflict" }, { inScope: false, why: "hold" }), { act: "skip", why: "hold" });
});

test("a PR handed back at this head is not re-synced; a new head retries", () => {
  const v = { ok: true, verdict: "conflict" };
  assert.equal(actFor(v, { inScope: true, labelled: true, head: H, handedAt: H }).act, "handed");
  assert.equal(actFor(v, { inScope: true, labelled: true, head: H2, handedAt: H }).act, "sync");
  assert.equal(newestMark([{ body: `x ${MARK(H)}`, created_at: "2026-12-17T01:00:00Z" }, { body: MARK(H2), created_at: "2026-12-17T02:00:00Z" }, { body: "plain" }]), H2);
  assert.equal(newestMark([]), null);
});

test("planRows: land PRs only, sweep verdicts joined by PR, comments read only for a labelled in-scope PR", () => {
  let reads = 0;
  const pulls = [pull(), pull({ number: 8, labels: [] }), pull({ number: 9, labels: [{ name: "land" }, { name: LABEL }], head: { sha: H2, ref: "claude/y", repo: { full_name: "brycejmurrin/f1-game" } } }), pull({ number: 10, draft: true })];
  const sweep = [{ ok: true, pr: 7, verdict: "conflict", why: "merge-tree" }, { ok: true, pr: 9, verdict: "no", why: "clean" }, { ok: true, pr: 10, verdict: "conflict", why: "m" }];
  const rows = planRows({ pulls, sweep, now: NOW, comments: () => { reads++; return []; } });
  assert.deepEqual(rows.map((r) => [r.pr, r.act]), [[7, "sync"], [9, "clear"], [10, "skip"]]);
  assert.equal(reads, 1);
  assert.equal(planRows({ pulls: [pull()], sweep: [], now: NOW })[0].act, "unknown");
});

// tools-ci-01 F5: page 1 of issue comments is the OLDEST 100, so a long PR's newest hand-back marker is on a later page.
test("issueComments pages until a short page; an unreadable list reads as unknown, never as no marker", () => {
  const filler = Array.from({ length: 100 }, (_, i) => ({ body: `log ${i}`, created_at: "2026-12-17T01:00:00Z" }));
  const pages = { "issues/7/comments?per_page=100&page=1": filler, "issues/7/comments?per_page=100&page=2": [{ body: MARK(H), created_at: "2026-12-17T03:00:00Z" }] };
  const seen = [];
  const request = (p) => (seen.push(p), p in pages ? { json: pages[p] } : { error: `HTTP 404 ${p}` });
  const list = issueComments(7, request);
  assert.equal(list.length, 101);
  assert.deepEqual(seen, Object.keys(pages));
  assert.equal(newestMark(list), H, "the page-2 marker is seen");
  const labelled = pull({ labels: [{ name: "land" }, { name: LABEL }] });
  const sweep = [{ ok: true, pr: 7, verdict: "conflict", why: "merge-tree" }];
  assert.equal(planRows({ pulls: [labelled], sweep, now: NOW, comments: (n) => issueComments(n, request) })[0].act, "handed");
  assert.equal(issueComments(7, () => ({ error: "HTTP 502" })), null);
  const row = planRows({ pulls: [labelled], sweep, now: NOW, comments: () => null })[0];
  assert.equal(row.act, "unknown", "an unreadable comment list must not re-sync and re-post");
});

test("syncMatrix: sync rows only, capped", () => {
  const rows = Array.from({ length: MAX_SYNCS + 2 }, (_, i) => ({ pr: i, branch: `b${i}`, head: H, act: "sync" })).concat([{ pr: 99, act: "clear" }]);
  const m = syncMatrix(rows);
  assert.equal(m.length, MAX_SYNCS);
  assert.deepEqual(m[0], { pr: 0, branch: "b0", head: H });
});

test("sync-pr outcome → act: synced, not needed, tip-red, a hand-written conflict, a failed verify, a refusal", () => {
  assert.equal(syncOutcome({ code: 0 }).outcome, "synced");
  assert.equal(syncOutcome({ code: 4 }).outcome, "not-needed");
  assert.equal(syncOutcome({ code: 5 }).outcome, "tip-red");
  const c = syncOutcome({ code: 1, log: "[sync-pr] STOPPED: real conflicts (not just generated files): js/game.js, docs/DECISIONS.md — resolve by hand\n" });
  assert.deepEqual(c, { outcome: "conflict", paths: ["js/game.js", "docs/DECISIONS.md"] });
  const v = syncOutcome({ code: 1, log: "[sync-pr] STOPPED: tooling-fast failed (exit 1)\n" });
  assert.equal(v.outcome, "verify-failed");
  assert.equal(v.stop, "tooling-fast failed (exit 1)");
  assert.equal(syncOutcome({ code: 3, log: "[sync-pr] REFUSED: working tree is dirty — commit first\n" }).outcome, "refused");
  assert.deepEqual(conflictPaths("nothing"), []);
});

test("the push side accepts only the sync's own commits on the planned head and a tip commit", () => {
  const ok = { added: [{ sha: H, committer: AUTO_SYNC_NAME }], headIsAncestor: true, tipIsAncestor: true };
  assert.equal(checkSynced(ok).ok, true);
  assert.match(checkSynced({ ...ok, headIsAncestor: false }).why, /PR head/);
  assert.match(checkSynced({ ...ok, tipIsAncestor: false }).why, /deploy-tip/);
  assert.match(checkSynced({ ...ok, added: [] }).why, /no commit/);
  assert.match(checkSynced({ ...ok, added: [{ sha: H, committer: "someone" }] }).why, /not the sync's/);
  assert.match(checkSynced({ ...ok, added: Array(MAX_SYNC_COMMITS + 1).fill(ok.added[0]) }).why, /at most/);
});

test("the hand-back comment names the verdict, the paths, the marker and the footer", () => {
  const b = commentBody({ head: H, verdict: "conflict", outcome: "conflict", paths: ["js/game.js"], runUrl: "https://x/run" });
  assert.match(b, /reads `conflict` at head aaaaaaa/);
  assert.match(b, /`js\/game\.js`/);
  assert.match(b, /pushed nothing and added `needs-sync`/);
  assert.ok(b.includes(MARK(H)));
  assert.match(b, /_Generated by \[Claude Code\]/);
  assert.match(commentBody({ head: H, verdict: "stale-red", outcome: "verify-failed", stop: "guards" }), /verify failed \(guards\)/);
  assert.equal(summaryLine({ pr: 7, verdict: "no", act: "none", why: "no" }), "- #7 `no` → none (no)");
});

test("parseArgs reads the subcommand and its flags", () => {
  assert.deepEqual(parseArgs(["sync", "--pr", "7", "--branch", "b", "--head", H, "--out", "d"]),
    { cmd: "sync", dryRun: false, out: "d", pr: "7", branch: "b", head: H, plan: undefined, results: undefined, help: false });
  assert.equal(parseArgs(["plan", "--dry-run"]).dryRun, true);
});

test("auto-sync.yml: PR code runs only in a read-only job with no secret; only act holds the app token", () => {
  const YAML = createRequire(import.meta.url)("yaml");
  const text = fs.readFileSync(path.join(ROOT, ".github/workflows/auto-sync.yml"), "utf8");
  const wf = YAML.parse(text);
  assert.deepEqual(wf.permissions, {});
  assert.equal(wf.concurrency["cancel-in-progress"], false);
  assert.ok(wf.on.workflow_dispatch.inputs.dry_run, "a dry-run input");
  assert.deepEqual(wf.on.push.branches, ["claude/f1-game-project-26h3ng"]);
  const { plan, sync, act } = wf.jobs;
  for (const [name, job] of Object.entries({ plan, sync })) {
    assert.ok(Object.values(job.permissions).every((v) => v === "read"), `${name} is read-only`);
    assert.ok(!JSON.stringify(job).includes("secrets."), `${name} holds no secret`);
    assert.equal(job.environment, undefined, `${name} runs outside the land environment`);
  }
  assert.equal(sync.strategy["max-parallel"], 1, "one sync at a time");
  assert.equal(act.environment.name, "land");
  assert.equal(act.permissions.contents, "read", "act pushes with the app token only");
  for (const job of [plan, sync, act]) {
    const co = job.steps.find((s) => String(s.uses || "").startsWith("actions/checkout@"));
    assert.equal(co.with.ref, "claude/f1-game-project-26h3ng", "every job checks out the deploy branch, never the PR");
    assert.equal(co.with["persist-credentials"], false);
  }
  assert.ok(!/\$\{\{\s*(matrix|inputs|github\.event)[^}]*\}\}/.test(wf.jobs.sync.steps.map((s) => s.run || "").join("\n")), "no expression in a run: line");
});

test("act: a zero-sync run's flattened plan.json is found (#13516)", () => {
  const nested = "artifacts/auto-sync-in/auto-sync-plan/plan.json", flat = path.join("artifacts/auto-sync-in", "plan.json");
  assert.equal(resolvePlanPath(nested, (f) => f === nested), nested, "the nested plan wins when present");
  assert.equal(resolvePlanPath(nested, (f) => f === flat), flat, "a lone artifact extracted into path itself");
  assert.equal(resolvePlanPath(nested, () => false), nested, "neither: the read names the asked path");
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch", "auto-sync-")), plan = path.join(dir, "plan.json");
  try {
    fs.writeFileSync(plan, JSON.stringify({ tip: "c".repeat(40), dryRun: true, rows: [] }));
    assert.equal(resolvePlanPath(path.join(dir, "auto-sync-plan", "plan.json")), plan);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("plan: one undecided PR is printed by number and the plan still exits 0 (#14204)", async (t) => {
  const lines = [];
  t.mock.method(console, "log", (m) => lines.push(String(m)));
  // Under CI the plan would append to the test step's own outputs.
  const ghOutput = process.env.GITHUB_OUTPUT;
  delete process.env.GITHUB_OUTPUT;
  t.after(() => { if (ghOutput !== undefined) process.env.GITHUB_OUTPUT = ghOutput; });
  const error = "refs/pull/8/head is missing on origin, and so is refs/heads/claude/x";
  const sweepOf = () => ({ ok: true, tip: H, results: [{ ok: true, pr: 7, verdict: "no", why: "clean" }, { ok: false, pr: 8, error }] });
  const code = await cmdPlan({ dryRun: true }, { readPulls: () => [pull(), pull({ number: 8 })], sweepOf, comments: () => [] });
  t.mock.restoreAll();
  assert.equal(code, 0);
  assert.ok(lines.some((l) => l.startsWith("= auto-sync none: #7 no")), lines.join("\n"));
  assert.ok(lines.includes(`= auto-sync unknown: #8 unknown (needs-sync could not decide: ${error})`), lines.join("\n"));
});

test("pushSynced: with no pull ref on origin the PR's branch is fetched; with neither it is unsafe (#14204)", () => {
  const DEPLOY = "claude/f1-game-project-26h3ng";
  const origin = mkTmpDir("auto-sync-origin-"), clone = mkTmpDir("auto-sync-clone-");
  const g = initRepo(origin, { branch: DEPLOY });
  const commit = (f) => { fs.writeFileSync(path.join(origin, f), f); g("add", "."); g("commit", "-qm", f); return g("rev-parse", "HEAD"); };
  commit("base");
  g("checkout", "-qb", "claude/x"); const head = commit("pr");
  g("checkout", "-q", DEPLOY); const tip = commit("tip");
  g("checkout", "-q", "--detach", head);
  g("-c", `user.name=${AUTO_SYNC_NAME}`, "merge", "-q", "--no-edit", tip);
  const synced = g("rev-parse", "HEAD"), bundle = path.join(origin, "sync.bundle");
  g("update-ref", "refs/auto-sync/7", synced);
  g("bundle", "create", bundle, "refs/auto-sync/7", `^${head}`, `^${tip}`);
  g("checkout", "-q", DEPLOY);
  const c = initRepo(clone, { branch: "work" });
  c("remote", "add", "origin", origin);
  const fetched = [];
  const git = (args) => {
    if (args[0] === "fetch" && args.includes("origin")) fetched.push(args.at(-1));
    const r = spawnSync("git", args, { cwd: clone, encoding: "utf8" });
    return { code: r.status ?? 1, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
  };
  const row = { pr: 7, branch: "claude/x", head }, res = { commit: synced, tip };
  assert.deepEqual(pushSynced(row, res, bundle, true, git), { done: `would push ${synced.slice(0, 8)} (1 sync commit(s))` });
  assert.deepEqual(fetched, ["+refs/pull/7/head:refs/auto-sync/head-7", "+refs/heads/claude/x:refs/auto-sync/head-7"]);
  assert.match(pushSynced({ ...row, branch: "claude/gone" }, res, bundle, true, git).unsafe, /^fetch failed: .*refs\/heads\/claude\/gone/);
});
