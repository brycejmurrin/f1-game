/* workflow-lint.test.mjs — tools/check/workflow-lint.mjs (actionlint + zizmor over .github/workflows).
 *
 * The tree must be clean, and the check must FAIL on a planted bad workflow (tests/fixtures/workflow-lint/bad)
 * while passing a good one — otherwise a green run could mean "the linter never ran".
 *
 * The binaries come from tools/env/install-lint-bins.sh. Absent: this test SKIPS and says so on stderr; under
 * APEX_REQUIRE_LINT_BINS=1 (the CI `lints` job) an absent binary is a FAILURE, never a silent pass.
 *
 * Run: node --test tests/unit/workflow-lint.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parse as parseYAML } from "yaml";
import { lintWorkflows } from "../../tools/check/workflow-lint.mjs";
import { ROOT, requireBins, resolveBin } from "../../tools/lib/lint-bins.mjs";
import { requireTool } from "../helpers/require-tool.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const FIX = "tests/fixtures/workflow-lint";
// Absent: skip loudly and count it (`# skipped N: <tool> missing` at exit); a FAILURE under
// APEX_REQUIRE_LINT_BINS=1 (the CI `lints` job) or APEX_REQUIRE_TOOLS naming the tool.
const gates = new Map();
const need = (tool) => {
  if (!gates.has(tool)) {
    const gate = requireTool(tool, !!resolveBin(tool), { strict: requireBins([]), hint: `bash tools/env/install-lint-bins.sh ${tool}` });
    if (gate.missing) console.error(`SKIP workflow-lint.test: ${gate.reason}`);
    gates.set(tool, gate);
  }
  return gates.get(tool).skip();
};
const row = (rows, tool) => rows.find((r) => r.tool === tool);

test("the tree's workflows are clean under actionlint", { skip: need("actionlint") }, () => {
  const r = row(lintWorkflows(), "actionlint");
  assert.equal(r.status, "clean", r.output);
});

test("the tree's workflows are clean under zizmor (offline)", { skip: need("zizmor") }, () => {
  const r = row(lintWorkflows(), "zizmor");
  assert.equal(r.status, "clean", r.output);
});

test("actionlint FAILS the planted bad workflow and passes the good one", { skip: need("actionlint") }, () => {
  const bad = row(lintWorkflows({ dir: `${FIX}/bad/.github/workflows`, useRepoConfig: false }), "actionlint");
  assert.equal(bad.status, "findings");
  assert.match(bad.output, /evnet/, "names the planted unknown context property");
  const good = row(lintWorkflows({ dir: `${FIX}/good/.github/workflows`, useRepoConfig: false }), "actionlint");
  assert.equal(good.status, "clean", good.output);
});

test("zizmor FAILS the planted bad workflow and passes the good one", { skip: need("zizmor") }, () => {
  const bad = row(lintWorkflows({ dir: `${FIX}/bad/.github/workflows`, useRepoConfig: false }), "zizmor");
  assert.equal(bad.status, "findings");
  assert.match(bad.output, /template-injection/);
  assert.match(bad.output, /unpinned-uses/);
  const good = row(lintWorkflows({ dir: `${FIX}/good/.github/workflows`, useRepoConfig: false }), "zizmor");
  assert.equal(good.status, "clean", good.output);
});

test("the suppression configs stay narrow and reasoned (no blanket off)", () => {
  const al = fs.readFileSync(path.join(ROOT, ".github/actionlint.yaml"), "utf8");
  for (const m of al.matchAll(/ignore:\s*\[?([^\n]*)/g)) assert.doesNotMatch(m[1], /['"]\.\*['"]/, "no catch-all actionlint ignore");
  const ignores = [...al.matchAll(/^\s+- '(.+)'/gm)].map((m) => m[1]);
  assert.ok(ignores.length >= 1 && ignores.every((p) => p.length > 8), `ignore patterns are specific messages: ${ignores}`);
  const zz = fs.readFileSync(path.join(ROOT, ".github/zizmor.yml"), "utf8");
  const disabled = [...zz.matchAll(/^  ([a-z-]+):\n\s+disable: true/gm)].map((m) => m[1]);
  assert.deepEqual(disabled, ["self-repository"], "only the reviewed audit is disabled");
  assert.match(zz, /#.*(actionlint|\$\/)/, "the disable carries its reason");
  // Inline `zizmor: ignore[...]` always names the audit and gives a reason after it.
  for (const f of fs.readdirSync(path.join(ROOT, ".github/workflows"))) {
    const text = fs.readFileSync(path.join(ROOT, ".github/workflows", f), "utf8");
    for (const m of text.matchAll(/zizmor: ignore(\[[^\]]*\])?(.*)$/gm)) {
      assert.match(m[1] || "", /^\[[a-z-]+\]$/, `${f}: a zizmor ignore names one audit`);
      assert.ok(m[2].trim().length >= 12, `${f}: a zizmor ignore says why`);
    }
  }
});

// These executable fixtures exercise the real CLI with shellcheck outside
// PATH. They need no installed linter and cannot start any browser workload.
function lintFixture(t) {
  const parent = path.join(ROOT, "artifacts", "workflow-lint-tests");
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, "override-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "clean.yml"), "name: fixture\non: push\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n");
  const executable = (name, body) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `#!${process.execPath}\nif(process.argv.includes('--version')) { console.log('fixture 1.0.0'); process.exit(0); }\n${body}\n`, { mode: 0o755 });
    return file;
  };
  const shellcheck = executable("custom shellcheck.cjs", `require('node:fs').appendFileSync(process.env.SC_CALLS, 'shellcheck\\n');
    if(process.env.SC_FINDING === '1') { console.error('SC2086: Double quote to prevent globbing'); process.exit(1); }`);
  const actionlint = executable("actionlint.cjs", `const fs = require('node:fs'), args = process.argv.slice(2);
    fs.writeFileSync(process.env.AL_ARGS, JSON.stringify(args));
    const index = args.indexOf('-shellcheck');
    const sc = index < 0 ? undefined : args[index + 1];
    if(sc) {
      const r = require('node:child_process').spawnSync(sc, ['--format=json', '-'], { encoding:'utf8', input:'echo $unquoted' });
      process.stdout.write(r.stdout || ''); process.stderr.write(r.stderr || '');
      process.exit(r.error ? 3 : r.status === 0 ? 0 : 1);
    }`);
  const zizmor = executable("zizmor.cjs", "");
  const argsLog = path.join(dir, "args.json"), callsLog = path.join(dir, "calls.txt");
  const env = { ...cleanEnv(), PATH: dir, APEX_ACTIONLINT: actionlint, APEX_SHELLCHECK: shellcheck,
    APEX_ZIZMOR: zizmor, AL_ARGS: argsLog, SC_CALLS: callsLog, SC_FINDING: "0" };
  return { dir, shellcheck, argsLog, callsLog, env,
    run: (extraEnv = {}) => spawnSync(process.execPath,
      [path.join(ROOT, "tools/check/workflow-lint.mjs"), "--dir", dir, "--require", "--json"],
      { cwd: ROOT, env: { ...env, ...extraEnv }, encoding: "utf8", timeout: 10000 }) };
}

test("actionlint receives the resolved PATH-external shellcheck and propagates its finding", (t) => {
  const fixture = lintFixture(t);
  const clean = fixture.run();
  assert.equal(clean.status, 0, clean.stderr);
  const args = JSON.parse(fs.readFileSync(fixture.argsLog, "utf8"));
  assert.equal(args[args.indexOf("-shellcheck") + 1], fixture.shellcheck, "forward the exact executable, including spaces");
  assert.equal(fs.readFileSync(fixture.callsLog, "utf8"), "shellcheck\n", "actionlint invoked the reported executable");
  const bad = fixture.run({ SC_FINDING: "1" });
  assert.equal(bad.status, 1, bad.stderr);
  const results = JSON.parse(bad.stdout);
  assert.equal(row(results, "actionlint").status, "findings");
  assert.match(row(results, "actionlint").output, /SC2086/);
});

test("an unavailable authoritative shellcheck override is skipped and explicitly disabled", (t) => {
  const fixture = lintFixture(t);
  const result = fixture.run({ APEX_SHELLCHECK: path.join(fixture.dir, "does-not-exist") });
  assert.equal(result.status, 1, "--require fails when shellcheck is unavailable");
  const results = JSON.parse(result.stdout);
  assert.equal(row(results, "shellcheck").status, "skipped");
  assert.match(result.stderr, /SKIP workflow-lint: shellcheck.*NOT CHECKED/);
  const args = JSON.parse(fs.readFileSync(fixture.argsLog, "utf8"));
  assert.ok(args.includes("-shellcheck"));
  assert.equal(args[args.indexOf("-shellcheck") + 1], "", "do not let actionlint discover an unrelated binary");
  assert.equal(fs.existsSync(fixture.callsLog), false);
});

// #11485 m2: a missing --dir is a tool error (exit 2, one line), not findings (1) or a readdirSync stack.
test("a --dir that does not exist exits 2 with one line and no stack", () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/check/workflow-lint.mjs"), "--dir", "does/not/exist"],
    { cwd: ROOT, env: cleanEnv(), encoding: "utf8", timeout: 10000 });
  // Exactly one line: a readdirSync ENOENT stack would add lines (exit 1 = findings was the old misreport).
  assert.deepEqual({ status: r.status, stderr: r.stderr }, { status: 2, stderr: "workflow-lint: --dir does/not/exist is not a directory\n" });
});

// APP TOKEN (#9633): the apex26-ci app key is a `land` ENVIRONMENT secret (deploy branch only), so every
// actions/create-github-app-token step sits in a job that runs in that environment, pinned to a full commit sha,
// fail-soft (continue-on-error, so Land never goes dark), and the key reaches nothing but that step's `private-key`.
test("app token: minted only in land-environment jobs, sha-pinned, fail-soft; the key goes nowhere else", () => {
  const dir = path.join(ROOT, ".github/workflows");
  let mints = 0;
  for (const f of fs.readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const wf = parseYAML(fs.readFileSync(path.join(dir, f), "utf8"));
    assert.equal(/secrets\.APEX_APP_(ID|KEY)/.test(JSON.stringify({ env: wf.env, on: wf.on })), false, `${f}: the app secrets are never workflow-scoped`);
    for (const [name, job] of Object.entries(wf.jobs || {})) {
      const where = `${f} ${name}`;
      assert.equal(/secrets\.APEX_APP_(ID|KEY)/.test(JSON.stringify(job.env || {})), false, `${where}: never job-scoped env`);
      for (const st of job.steps || []) {
        const isMint = /^actions\/create-github-app-token@/.test(st.uses || "");
        const s = JSON.stringify({ env: st.env, run: st.run, with: isMint ? undefined : st.with });
        assert.equal(/secrets\.APEX_APP_(ID|KEY)/.test(s), false, `${where} "${st.name || st.uses}": the app secrets reach only the mint step`);
        if (!isMint) continue;
        mints++;
        const env = typeof job.environment === "string" ? job.environment : job.environment?.name;
        const next = job.steps[job.steps.indexOf(st) + 1]?.run || "";
        // One fact object per mint: a failure diffs every property at once.
        assert.deepEqual({
          shaPinned: /^actions\/create-github-app-token@[0-9a-f]{40}$/.test(st.uses), // full commit sha
          env, // the land environment holds APEX_APP_ID / APEX_APP_KEY
          failSoft: st["continue-on-error"], // Land never goes dark
          id: st.id, // steps.app.outputs.token
          key: st.with?.["private-key"],
          narrowed: Object.keys(st.with || {}).some((k) => k.startsWith("permission-")), // zizmor github-app
          warnsOnFailedMint: /::warning::apex26-ci app token NOT minted/.test(next),
          logsRateLimit: /gh api rate_limit/.test(next),
        }, {
          shaPinned: true, env: "land", failSoft: true, id: "app", key: "${{ secrets.APEX_APP_KEY }}",
          narrowed: true, warnsOnFailedMint: true, logsRateLimit: true,
        }, `${where}: the mint step and its rate-limit/warning step`);
        for (const checkout of (job.steps || []).filter((x) => /actions\/checkout@/.test(x.uses || ""))) {
          if (f === "land.yml" && name === "post" && /^ci_reader(_retry)?$/.test(checkout.id)) {
            assert.deepEqual(checkout.with, {
              ref: "${{ github.workflow_sha }}", path: ".land-ci", "sparse-checkout": "tools/ci/lib/land-ci-evidence.mjs",
              "sparse-checkout-cone-mode": false, "persist-credentials": false,
            }, `${where}: the reader is the only file from the workflow's immutable revision`);
          } else {
            assert.equal(!!checkout.with?.ref && !/DEPLOY_BRANCH|claude\/f1-game-project-26h3ng/.test(checkout.with.ref), false,
              `${where}: a job holding the app token checks out only the deploy branch`);
          }
        }
      }
    }
  }
  assert.ok(mints >= 1, "at least one mint step exists");
});
