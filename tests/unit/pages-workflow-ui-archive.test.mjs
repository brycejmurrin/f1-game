/* pages-workflow-ui-archive.test.mjs — pages.yml's `notify-ui-archive` job (#13732 row 1).
 *
 * brycejmurrin/f1-game-ui-archive runs detection only on repository_dispatch f1-game-pages-deployed. This pins
 * the sender: keyed on deploy and verify-live both succeeding (#13747 ruling: once the CDN serves the build), never red, no GITHUB_TOKEN scope, the
 * secret only in env, and the step's shell (run here with a stub `gh` on PATH) skips on an empty secret, warns on
 * a failed POST and sends the published sha in client_payload — always exiting 0.
 *
 * Run: node --test tests/unit/pages-workflow-ui-archive.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import cp from "node:child_process";
import { parse as parseYAML } from "yaml";
import { pagesWorkflow } from "../helpers/ci-workflow.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const pages = parseYAML(pagesWorkflow);
const job = pages.jobs["notify-ui-archive"];
const step = job?.steps?.[0];

test("notify-ui-archive keys on deploy AND verify-live succeeding and can never fail the run", () => {
  assert.ok(job, "pages.yml has a notify-ui-archive job");
  assert.deepEqual(job.needs, ["verdict", "deploy", "verify-live"]);
  assert.equal(job.if, "${{ !cancelled() && needs.deploy.result == 'success' && needs.verify-live.result == 'success' }}");
  assert.equal(job["continue-on-error"], true);
  assert.equal(step["continue-on-error"], true);
  assert.deepEqual(job.permissions, {}, "a PAT secret does the dispatch; the job needs no GITHUB_TOKEN scope");
  assert.ok(job["timeout-minutes"] <= 5);
  assert.equal(job.steps.length, 1, "no checkout: the job runs no repository code");
});

test("the token travels only as env, and the deploy job's permissions are unchanged", () => {
  assert.equal(step.env.DISPATCH_TOKEN, "${{ secrets.UI_ARCHIVE_DISPATCH_TOKEN }}");
  assert.equal(step.env.ARCHIVE_REPO, "brycejmurrin/f1-game-ui-archive");
  assert.doesNotMatch(step.run, /\$\{\{/, "no expression interpolated into the shell");
  assert.deepEqual(pages.jobs.deploy.permissions, { contents: "read", pages: "write", "id-token": "write" });
});

function runStep(token, ghExit) {
  const dir = mkTmpDir("ui-archive-dispatch-");
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const log = path.join(dir, "gh.log");
  fs.writeFileSync(path.join(bin, "gh"),
    `#!/usr/bin/env bash\njq -cn --arg tok "\${GH_TOKEN:-}" --argjson body "$(cat)" '{args: $ARGS.positional, token: $tok, body: $body}' --args -- "$@" >> "${log}"\nexit ${ghExit}\n`, { mode: 0o755 });
  const r = cp.spawnSync("bash", ["-c", step.run], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      DISPATCH_TOKEN: token,
      ARCHIVE_REPO: "brycejmurrin/f1-game-ui-archive",
      PREVIOUS_SHA: "a".repeat(40),
      BUILD: "1234",
      GITHUB_SHA: "b".repeat(40),
      GITHUB_RUN_ID: "99",
    },
  });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  fs.rmSync(dir, { recursive: true, force: true });
  const kinds = r.stdout.split("\n").map((l) => l.split("::")[1]).filter(Boolean);
  return { ...r, calls, kinds };
}

const hasJq = cp.spawnSync("jq", ["--version"]).status === 0;

test("an empty secret skips with a notice and calls nothing", { skip: !hasJq && "jq missing" }, () => {
  const r = runStep("", 0);
  assert.equal(r.status, 0);
  assert.deepEqual(r.kinds, ["notice"]);
  assert.deepEqual(r.calls, []);
});

test("a set secret POSTs the dispatch with the published sha", { skip: !hasJq && "jq missing" }, () => {
  const r = runStep("s3cret-value", 0);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, [{
    args: ["api", "--method", "POST", "repos/brycejmurrin/f1-game-ui-archive/dispatches", "--input", "-"],
    token: "s3cret-value",
    body: {
      event_type: "f1-game-pages-deployed",
      client_payload: { sha: "b".repeat(40), previous_sha: "a".repeat(40), build: "1234", run_id: "99" },
    },
  }]);
  assert.deepEqual(r.kinds, ["notice"]);
  assert.equal((r.stdout + r.stderr).includes("s3cret-value"), false, "the token never reaches the log");
});

test("a failed POST is a warning, never a red", { skip: !hasJq && "jq missing" }, () => {
  const r = runStep("s3cret-value", 1);
  assert.equal(r.status, 0);
  assert.equal(r.calls.length, 1);
  assert.deepEqual(r.kinds, ["warning"]);
});
