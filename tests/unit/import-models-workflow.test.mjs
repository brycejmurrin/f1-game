import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const workflow = fs.readFileSync(
  path.join(ROOT, ".github/workflows/import-models.yml"), "utf8");

test("imports serialize by their output branch across source refs", () => {
  assert.match(workflow,
    /group: import-models-\$\{\{ github\.repository \}\}-\$\{\{ inputs\.commit_branch \|\| 'bot\/model-import' \}\}/,
    "dispatches targeting one bot branch must not race just because they came from different refs");
  assert.doesNotMatch(workflow, /group: import-models-\$\{\{ github\.ref \}\}/,
    "source-ref concurrency permits two runs to overwrite one output branch");
});

function executableShell() {
  const lines = workflow.split("\n");
  const scripts = [];
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i].match(/^(\s*)run:\s*\|\s*$/);
    if (!start) continue;
    const indent = start[1].length;
    const body = [];
    for (i++; i < lines.length; i++) {
      const lineIndent = lines[i].match(/^(\s*)/)[1].length;
      if (lines[i].trim() && lineIndent <= indent) {
        i--;
        break;
      }
      body.push(lines[i]);
    }
    scripts.push(body.join("\n"));
  }
  return scripts.join("\n");
}

test("dispatch inputs enter shell only through environment variables", () => {
  for (const mapping of [
    "MODEL_URL: ${{ inputs.url }}",
    "MODEL_MAT: ${{ inputs.mat }}",
    "MODEL_HEIGHT: ${{ inputs.height }}",
    "MODEL_PREFIX: ${{ inputs.prefix }}",
    "MODEL_AUTHOR: ${{ inputs.author }}",
    "COMMIT_BRANCH: ${{ inputs.commit_branch }}",
  ]) {
    assert.match(workflow, new RegExp(`^\\s+${mapping.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"),
      `missing step-level environment mapping: ${mapping}`);
  }
  assert.doesNotMatch(executableShell(), /\${{\s*inputs\./,
    "workflow-dispatch expressions must never be expanded into executable shell");
});

test("the download step accepts only a quoted HTTPS URL", () => {
  assert.match(workflow, /case "\$MODEL_URL" in/);
  assert.match(workflow, /https:\/\/\*\)/);
  assert.match(workflow, /curl [^\n]* -- "\$MODEL_URL"/);
});

test("the commit step validates and quotes a non-deploy branch", () => {
  assert.match(workflow, /case "\$COMMIT_BRANCH" in/);
  assert.match(workflow, /claude\/f1-game-project-26h3ng\|""\|\[!a-z0-9\]\*\|\*\[!a-z0-9\._\/-\]\*/);
  assert.match(workflow, /git check-ref-format --branch "\$COMMIT_BRANCH"/);
  assert.match(workflow, /git checkout -B "\$COMMIT_BRANCH"/);
  assert.doesNotMatch(workflow, /git checkout -B "\${{\s*inputs\.commit_branch\s*}}"/);
});

test("model imports check the generated shell and commit without a bump", () => {
  const shell = executableShell();
  const changed = shell.indexOf("git diff --cached --quiet");
  const check = shell.indexOf("node tools/gen/gen-shell.mjs --check");
  const commit = shell.indexOf("git commit -m");
  assert.ok(changed >= 0 && check > changed && commit > check,
    "the generated shell is checked after a real model change and before the commit (no bump: the deploy stamps the generation)");
  assert.doesNotMatch(shell, /bump-cache\.mjs --apply/,
    "the bot never rewrites the committed shell; pages.yml stamps the generation at deploy");
  assert.doesNotMatch(shell, /git add index\.html version\.json/,
    "nothing in the shell changes on a model import, so nothing there is staged");
});

test("15-F9: the bot never force-pushes a branch it did not create", async () => {
  const cp = await import("node:child_process");
  const guard = /# BEGIN force-push guard[^\n]*\n([\s\S]*?)\n\s*# END force-push guard/.exec(workflow)?.[1]
    .replace(/^ {10}/gm, "");
  assert.ok(guard, "the force-push guard is present in the commit step");
  assert.doesNotMatch(workflow, /git push -f\b|git push --force(?!-with-lease)/, "no unconditional force push");
  assert.match(workflow, /git push \$\{PUSH_LEASE:\+"\$PUSH_LEASE"\} origin "\$COMMIT_BRANCH"/);

  const dir = mkTmpDir("import-models-guard-");
  const sh = (cwd, ...a) => cp.execFileSync("git", a, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  try {
    const origin = path.join(dir, "origin.git"), work = path.join(dir, "work");
    cp.execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
    sh(dir, "clone", "-q", origin, work);
    sh(work, "config", "user.email", "t@t");
    const commitAs = (name, branch) => {
      sh(work, "config", "user.name", name);
      sh(work, "checkout", "-q", "-B", branch);
      fs.writeFileSync(path.join(work, `${branch.replace(/\//g, "_")}.txt`), name);
      sh(work, "add", "-A"); sh(work, "commit", "-qm", `by ${name}`);
      sh(work, "push", "-q", "origin", branch);
    };
    commitAs("a human", "main");
    commitAs("a human", "cursor/someone-elses-live-head");
    commitAs("apex-model-bot", "bot/model-import");
    sh(work, "checkout", "-q", "main");
    const run = (branch) => cp.spawnSync("bash", ["-c", `set -euo pipefail\n${guard}\necho "LEASE=\${PUSH_LEASE}"`],
      { cwd: work, encoding: "utf8", env: { ...cleanEnv(), COMMIT_BRANCH: branch } });

    const live = run("cursor/someone-elses-live-head");
    assert.equal(live.status, 2, "another session's branch is refused");
    assert.match(live.stdout, /refusing to overwrite/);
    assert.equal(run("main").status, 2, "the repository default branch is refused");

    const fresh = run("bot/brand-new");
    assert.equal(fresh.status, 0, fresh.stderr);
    assert.match(fresh.stdout, /LEASE=\n/, "a new branch is pushed plainly, no force at all");

    const mine = run("bot/model-import");
    assert.equal(mine.status, 0, mine.stderr);
    const tip = sh(origin, "rev-parse", "bot/model-import");
    assert.match(mine.stdout, new RegExp(`LEASE=--force-with-lease=bot/model-import:${tip}`), "the bot's own branch is replaced under a lease on its tip");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// G227 (#10994): ls-remote's exit 2 alone means "absent"; a network or auth
// failure (128) fails the step instead of skipping the not-the-bot's-tip guard.
test("the force-push guard branches on ls-remote's exit code: 0 exists, 2 absent, else fail", async () => {
  const guard = /# BEGIN force-push guard[^\n]*\n([\s\S]*?)\n\s*# END force-push guard/.exec(workflow)?.[1]
    .replace(/^ {10}/gm, "");
  assert.ok(guard);

  const cp = await import("node:child_process");
  const dir = mkTmpDir("import-models-lsrc-");
  try {
    cp.execFileSync("git", ["init", "-q", dir]);
    // origin points nowhere: ls-remote exits 128, which must stop the step.
    cp.execFileSync("git", ["-C", dir, "remote", "add", "origin", path.join(dir, "no-such-repo.git")]);
    const r = cp.spawnSync("bash", ["-c", `set -euo pipefail\n${guard}\necho "LEASE=\${PUSH_LEASE}"`],
      { cwd: dir, encoding: "utf8", env: { ...cleanEnv(), COMMIT_BRANCH: "bot/model-import" } });
    // Exit 128 is the guard's own exit: a skipped guard would print LEASE= and exit 0.
    assert.equal(r.status, 128, r.stdout + r.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a failing assets.mjs verify fails the job before the upload, commit and push", () => {
  const verify = workflow.indexOf("- name: Verify the pack");
  const upload = workflow.indexOf("- name: Upload baked models as an artifact");
  const commit = workflow.indexOf("- name: Commit to the bot branch");
  assert.ok(verify >= 0 && upload > verify && commit > upload,
    "verify is its own step, ahead of the upload and the commit/push steps (a failed step skips the ones after it)");
  const step = workflow.slice(verify, upload);
  assert.match(step, /if ! node tools\/gen\/assets\.mjs verify; then\n\s+echo "::error::[^\n]*"\n\s+exit 1\n\s+fi/,
    "a verify failure exits non-zero");
  assert.doesNotMatch(step, /\bif:/, "the verify step runs on the default success() condition, never always()");
  assert.doesNotMatch(workflow, /assets\.mjs verify \|\|/, "verify is never downgraded to a warning");
  assert.doesNotMatch(workflow, /assets\.mjs credits \|\| true/, "a credits failure is not swallowed either");
  for (const later of [workflow.slice(upload, commit), workflow.slice(commit)]) {
    assert.doesNotMatch(later, /^\s+if:\s*(\$\{\{\s*)?(always|failure)\(\)/m,
      "no later step runs after a failed verify");
  }
});

test("the bake step fails when the importer imports nothing", () => {
  const bake = workflow.slice(workflow.indexOf("- name: Bake models"), workflow.indexOf("- name: Verify the pack"));
  assert.match(bake, /run: \|\n\s+set -euo pipefail\n/, "the importer's exit 2 (every model skipped) stops the job");
  assert.match(bake, /node tools\/gen\/import-models\.mjs _extract/);
  assert.doesNotMatch(bake, /import-models\.mjs[^\n]*\|\|/, "the importer's status is never swallowed");
});
