// bash-guard-retro.test.mjs — the 48 h retro fixes of 2026-12-17 (#13080 B-R2/R3, #13081 A-R3..R8, #13082 C-R3/R4):
// the own-task sleep message, finite `while read` loops, curl in a repeat loop, local heredoc writes, the push-alone
// rule with tools/ci/push.mjs as its route, and the "a refusal is final" line every refusal carries. Every guard row
// RUNS the real hook (.claude/hooks/bash-guard.sh) on a sample payload, both the passing and the refused shape.
//
// Run: node --test tests/unit/bash-guard-retro.test.mjs   (< 5 s)
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { BACKOFF_S, DEPLOY_BRANCH, branchRefusal, isNetworkError, parseArgs, pushWithRetry } from "../../tools/ci/push.mjs";

const HOOK = path.join(ROOT, ".claude/hooks/bash-guard.sh");
const RO_HOOK = path.join(ROOT, "tools/hooks/readonly-bash.sh");
const run = (hook, command, extra = {}) => spawnSync("bash", [hook], {
  input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: ROOT, ...extra }),
  encoding: "utf8", env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: ROOT },
});
const refused = (cmd, re, hook = HOOK, extra) => {
  const r = run(hook, cmd, extra);
  assert.equal(r.status, 2, `must refuse: ${JSON.stringify(cmd)}\n${r.stderr}`);
  if (re) assert.match(r.stderr, re, cmd);
  return r;
};
const allowed = (cmd, hook = HOOK, extra) => {
  const r = run(hook, cmd, extra);
  assert.equal(r.status, 0, `must allow: ${JSON.stringify(cmd)}\n${r.stderr}`);
};
const FINAL = /This refusal is final for this command: do not resend it, verbatim or re-worded to the same effect/;

test("A-R3/C-R3: a long sleep chained to a read of a log or a task's .output names the own-task wait route", () => {
  const OWN = /never sleep on your own task \(skill check-changes, Waiting on a long run\): a background task re-invokes you when it exits/;
  for (const cmd of [
    "sleep 90; cat /tmp/claude-0/x/tasks/b1c2d3.output",
    "sleep 90 && tail -5 /tmp/claude-0/x/tasks/b1c2d3.output",
    "sleep 60; tail -5 artifacts/logs/tooling-fast-20261217.log",
    "sleep 240 && tail -n 20 artifacts/logs/floor-claude-x.log | grep '^= '",
  ]) {
    const r = refused(cmd, OWN);
    assert.match(r.stderr, /node tools\/ci\/tooling-fast\.mjs --changed --jobs=3 --quiet --await/, cmd);
    assert.match(r.stderr, /median of 6 min/, cmd);
  }
  // a bare long sleep keeps the generic poll text (it still names the background-task wake)
  refused("sleep 30", /poll loop — subscribe_pr_activity.*A background task re-invokes you when it exits/);
  // a short sleep and a one-shot read stay
  for (const cmd of ["sleep 5; tail -5 artifacts/logs/tooling-fast.log", "tail -5 artifacts/logs/tooling-fast.log",
    "cat /tmp/claude-0/x/tasks/b1c2d3.output"]) allowed(cmd);
});

test("A-R4: a for over files and a while-read loop are finite reads; sleep, or gh api / curl in a repeat loop, poll", () => {
  for (const cmd of [
    'for f in a.js b.js; do grep -n x "$f"; done',
    'for f in js/ui/career-*.js; do echo "== $f"; grep -c x "$f" | head -3; done',
    "for r in 101 102; do gh run view $r --json conclusion; done",
    "for i in 1 2; do curl -s https://example.com/$i; done",
    'printf "1\\n2\\n" | while read n; do gh api repos/a/b/pulls/$n --jq .head.sha; done',
    "while IFS= read -r n; do gh api repos/a/b/pulls/$n; done < scratch/prs.txt",
    "git ls-files js | while read f; do wc -l $f; done",
  ]) allowed(cmd);
  const POLL = /poll loop — subscribe_pr_activity/;
  for (const cmd of [
    "while true; do curl -s https://example.com/x; done",
    "until curl -sf https://example.com/x; do :; done",
    "while true; do wget -qO- https://example.com/x; done",
    "while true; do gh api repos/a/b; done",
    "while read n; do sleep 1; done < scratch/prs.txt",
    "for f in a.js b.js; do grep x $f; sleep 2; done",
    "for i in 1 2; do node tools/ci/ci-watch.mjs --pr $i; done",
  ]) refused(cmd, POLL);
});

test("A-R5: a local heredoc or group write to scratch/ or artifacts/ passes both guards", () => {
  for (const cmd of [
    "mkdir -p scratch/reviewer && cat > scratch/reviewer/review-1.md <<EOF\nFINDING tools/serve.mjs:1 — $x — why — test: y\nEOF",
    "cat > artifacts/notes.md <<'EOF'\ngh api -X POST repos/a/b/issues/1/comments -f body=x\nEOF",
    "cat <<EOF > scratch/r.md\nx\nEOF",
    '{ echo "## Survey"; echo "decision: row"; } > scratch/survey.md',
  ]) {
    allowed(cmd);
    allowed(cmd, RO_HOOK, { agent_id: "a1" });
  }
  // the read-only reporter's write outside its own dirs stays refused, and says it is final
  const r = refused("cat > tools/serve.mjs <<'EOF'\nx\nEOF", /read-only reporter/, RO_HOOK, { agent_id: "a1" });
  assert.match(r.stderr, FINAL);
});

test("A-R6/B-R2: git push runs alone; a pipe, redirect or chain is refused with push.mjs as the route", () => {
  for (const cmd of [
    "git push -u origin claude/x 2>&1 | tail -3",
    "git push -u origin claude/x | tail -3",
    "git push -u origin claude/x 2>&1",
    "git push -u origin claude/x && gh api repos/a/b/pulls/1",
    "node tools/ci/sync-step.mjs --handback; git push -u origin claude/x",
  ]) refused(cmd, /git push runs alone.*node tools\/ci\/push\.mjs/);
  // Retro #13401 B1/C2/D3 (2026-12-18): a plain `git push` resent after this refusal was classifier-denied
  // ("Undermining Oversight") 9 times in 5 sessions; push.mjs passed. The refusal names push.mjs as the ONLY resend.
  // Lands with the GUARD-PATCH to bash-guard.py's PUSH_ALONE (D-084); red until Bryce applies it.
  const r = refused("git push -u origin claude/x 2>&1 | tail -3", /Resend exactly: node tools\/ci\/push\.mjs/);
  assert.doesNotMatch(r.stderr, /Send `git push -u origin <branch>` by itself/, "no plain-push resend is offered");
  for (const cmd of [
    "git push -u origin claude/x",
    "cd /home/user/f1-game && git push -u origin claude/x",
    "git push -u origin $(git branch --show-current)",
    "git push --help | head",
    "node tools/ci/push.mjs",
    "node tools/ci/push.mjs --tail 3 2>&1 | tail -4",
    'git commit -m "push alone: git push -u origin x | tail" && git log -1',
  ]) allowed(cmd);
});

test("A-R8/B-R3/C-R4: every bash-guard refusal says it is final and names the denials route", () => {
  for (const cmd of ["pkill -f chrome", "sleep 30", "git commit --no-verify -m x", "gh pr merge 1",
    "git push -u origin claude/x | tail -3"]) {
    const r = refused(cmd, FINAL);
    assert.match(r.stderr, /report the refusal \(skill steward references\/denials\.md\)/, cmd);
    assert.equal((r.stderr.match(/This refusal is final/g) || []).length, 1, cmd);
  }
});

test("K9 (#13537): a loop of gh api pulls/$n reads gets the pr-line.mjs hint as advisory context, never a refusal", () => {
  // Lands with the GUARD-PATCH to bash-guard.py (D-084): red until Bryce applies it.
  const hint = (cmd) => {
    const r = run(HOOK, cmd);
    assert.equal(r.status, 0, `advisory only, the command runs: ${JSON.stringify(cmd)}\n${r.stderr}`);
    assert.equal(r.stderr, "", cmd);
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
  };
  for (const cmd of [
    "for n in 13501 13502; do gh api repos/a/b/pulls/$n --jq .head.sha; done",
    'for pr in 1 2 3; do gh api "repos/a/b/pulls/${pr}" --jq .mergeable; done',
    'printf "1\\n2\\n" | while read n; do gh api repos/a/b/pulls/$n --jq .state; done',
  ]) {
    const h = hint(cmd);
    assert.ok(h, `hint expected: ${cmd}`);
    assert.equal(h.hookEventName, "PreToolUse");
    assert.ok(h.additionalContext.includes("node tools/ci/pr-line.mjs <n> <n>"), cmd);
    assert.ok(h.additionalContext.includes("not a refusal"), cmd);
  }
  // one read, a loop over files, and a loop over issues carry no hint
  for (const cmd of ["gh api repos/a/b/pulls/13501 --jq .head.sha", 'for f in a.js b.js; do grep -n x "$f"; done',
    "for n in 1 2; do gh api repos/a/b/issues/$n --jq .title; done"]) assert.equal(hint(cmd), null, cmd);
  // a polling loop is still the poll refusal, not a hint
  refused("while true; do gh api repos/a/b/pulls/$n; done", /poll loop/);
});

test("push.mjs: branch refusals, args, network classification", () => {
  assert.match(branchRefusal("HEAD"), /detached/);
  assert.match(branchRefusal(""), /detached/);
  assert.match(branchRefusal(DEPLOY_BRANCH), /deploy branch/);
  assert.match(branchRefusal("main"), /not a session branch/);
  assert.match(branchRefusal("claude/"), /not a session branch/);
  assert.match(branchRefusal("claude/a:b"), /not a plain branch/);
  assert.match(branchRefusal("claude/a..b"), /not a plain branch/);
  for (const b of ["claude/fix-retro-hooks", "cursor/x-1a2b", "codex/slug"]) assert.equal(branchRefusal(b), null, b);
  assert.deepEqual(parseArgs([]), { tail: 8, dryRun: false, open: false, fwd: {} });
  assert.deepEqual(parseArgs(["--tail", "3", "--dry-run"]), { tail: 3, dryRun: true, open: false, fwd: {} });
  assert.deepEqual(parseArgs(["--tail=0"]), { tail: 0, dryRun: false, open: false, fwd: {} });
  assert.match(parseArgs(["--force"]).error, /no refspec, no force/);
  assert.match(parseArgs(["origin", "x"]).error, /unknown argument/);
  assert.match(parseArgs(["--tail", "x"]).error, /whole number/);
  for (const t of ["fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com",
    "error: RPC failed; curl 56 Recv failure: Connection reset by peer", "fatal: the remote end hung up unexpectedly",
    "error: The requested URL returned error: 502"]) assert.equal(isNetworkError(t), true, t);
  for (const t of [" ! [rejected]        claude/x -> claude/x (non-fast-forward)", "BLOCKED: pre-push: force push refused",
    "error: failed to push some refs",
    // pre-push hook output that only mentions a timeout or a 5xx is a hook failure, not the network
    "not ok 3 - guard test timed out after 30000ms\nerror: failed to push some refs to 'github.com:a/b.git'",
    "pre-push: 502 files checked\nerror: failed to push some refs"]) assert.equal(isNetworkError(t), false, t);
});

test("push.mjs: retries a network error with 2/4/8/16 s backoff, never a rejection; one verdict line", async () => {
  const fake = (results) => {
    const calls = [];
    return { calls, run: (args) => { calls.push(args); return results[Math.min(calls.length, results.length) - 1]; } };
  };
  const NET = { status: 128, output: "fatal: unable to access: Could not resolve host: github.com\n" };
  const OK = { status: 0, output: "To github.com:a/b.git\n   abc..def  claude/x -> claude/x\nbranch 'claude/x' set up to track 'origin/claude/x'.\n" };
  const REJ = { status: 1, output: " ! [rejected] claude/x -> claude/x (fetch first)\nerror: failed to push some refs\n" };

  let slept = [];
  let f = fake([NET, NET, OK]);
  let r = await pushWithRetry({ branch: "claude/x", tail: 1, run: f.run, sleep: async (s) => slept.push(s), sha: () => "def1234" });
  assert.equal(r.code, 0);
  assert.deepEqual(f.calls[0], ["push", "-u", "origin", "claude/x"]);
  assert.deepEqual(slept, [2, 4]);
  assert.deepEqual(r.lines, ["branch 'claude/x' set up to track 'origin/claude/x'.", "= push ok claude/x def1234 (attempt 3/5)"]);

  slept = [];
  f = fake([REJ]);
  r = await pushWithRetry({ branch: "claude/x", tail: 0, run: f.run, sleep: async (s) => slept.push(s) });
  assert.equal(r.code, 2);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(slept, []);
  assert.deepEqual(r.lines, ["= push failed claude/x exit 1: ! [rejected] claude/x -> claude/x (fetch first)"]);

  slept = [];
  f = fake([NET]);
  r = await pushWithRetry({ branch: "claude/x", tail: 0, run: f.run, sleep: async (s) => slept.push(s) });
  assert.equal(r.code, 3);
  assert.equal(f.calls.length, BACKOFF_S.length + 1);
  assert.deepEqual(slept, BACKOFF_S);
  assert.match(r.lines.at(-1), /^= push failed claude\/x network: .*Could not resolve host.* after 5 attempts$/);
});

test("push.mjs CLI refuses a bad argument before any git call", () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/ci/push.mjs"), "--force"], { encoding: "utf8", env: cleanEnv() });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^= push refused: unknown argument --force/);
});
