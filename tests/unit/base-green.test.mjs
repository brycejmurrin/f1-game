// base-green.test.mjs — the one question the delta gate asks on a deploy push.
//
// tools/ci/base-green.sh says whether a sha was gated green: first-attempt
// green over its ci.yml and pages.yml runs (tools/ci/lib/green.mjs, #8268;
// the reader's own cases: green-reader.test.mjs). Only `green`
// may narrow the node plan or the sweeps on a push: `red` and `unknown` run
// everything. Exercised against a fake `gh` on PATH, so every branch of the
// verdict is driven by a fixture rather than trusted.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(ROOT, "tools/ci/base-green.sh");
const SHA = "0123456789abcdef0123456789abcdef01234567";

/** Run the script with a fake `gh` that prints `body` (or exits 1 when null). */
function run(body, sha = SHA, extraEnv = {}) {
  const dir = mkTmpDir("apex-base-green-");
  try {
    const gh = path.join(dir, "gh");
    fs.writeFileSync(gh, body === null ? "#!/usr/bin/env bash\nexit 1\n" : `#!/usr/bin/env bash\ncat <<'EOF'\n${body}\nEOF\n`);
    fs.chmodSync(gh, 0o755);
    const r = spawnSync("bash", [SCRIPT, sha], {
      cwd: ROOT, encoding: "utf8",
      env: { ...cleanEnv(), PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", GH_TOKEN: "x", ...extraEnv },
    });
    return { out: r.stdout.trim(), err: r.stderr, status: r.status };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const runs = (...rows) => JSON.stringify({ workflow_runs: rows.map(([path, status, conclusion, over = {}], i) => ({ id: i + 1, run_attempt: 1, path, status, conclusion, ...over })) });

test("green: the newest run of every gate workflow on the sha passed on its first attempt", () => {
  assert.equal(run(runs([".github/workflows/ci.yml", "completed", "success"])).out, "green");
  assert.equal(run(runs([".github/workflows/ci.yml", "completed", "success"], [".github/workflows/pages.yml", "completed", "success"])).out, "green");
  assert.equal(run(runs([".github/workflows/pages.yml", "completed", "success"])).out, "green", "a deploy of the sha is a gate too");
  assert.equal(run(runs([".github/workflows/ci.yml", "completed", "cancelled"], [".github/workflows/ci.yml", "completed", "success"])).out, "green",
    "a cancelled run that a newer run replaced is not a red");
});

test("red: a gate workflow's newest run failed, was cancelled, or passed only on a re-run", () => {
  assert.equal(run(runs([".github/workflows/ci.yml", "completed", "failure"])).out, "red");
  assert.equal(run(runs([".github/workflows/ci.yml", "completed", "failure"], [".github/workflows/pages.yml", "completed", "success"])).out, "red",
    "#8268: a green pages.yml does not cure a red ci.yml on the same sha");
  assert.equal(run(runs([".github/workflows/ci.yml", "completed", "success", { run_attempt: 2 }])).out, "red", "a retried pass is red (rule 9)");
  assert.equal(run(runs([".github/workflows/ci.yml", "completed", "success"], [".github/workflows/ci.yml", "completed", "failure"])).out, "red",
    "the newest run decides: an older green under a newer red is red");
  assert.equal(run(runs([".github/workflows/ci.yml", "completed", "cancelled"], [".github/workflows/docs-guards.yml", "completed", "success"])).out, "red",
    "docs-guards is not the gate");
});

test("unknown: no gate run yet, an in-progress one, an API error, a bad body, no sha, no gh", () => {
  assert.equal(run(runs()).out, "unknown");
  assert.equal(run(runs([".github/workflows/ci.yml", "in_progress", null])).out, "unknown");
  assert.equal(run(runs([".github/workflows/ci.yml", "completed", "success"], [".github/workflows/pages.yml", "in_progress", null])).out, "unknown",
    "a gate workflow still running: the verdict is not in");
  assert.equal(run(null).out, "unknown", "API failure");
  assert.equal(run("not json").out, "unknown");
  assert.equal(run(runs([".github/workflows/ci.yml", "completed", "success"]), "").out, "unknown", "empty sha");
  assert.equal(run(runs([".github/workflows/ci.yml", "completed", "success"]), "0000000000000000000000000000000000000000").out, "unknown", "the null sha of a first push");
  const r = spawnSync("/bin/bash", [SCRIPT, SHA], { cwd: ROOT, encoding: "utf8", env: { PATH: "/nonexistent", GITHUB_REPOSITORY: "o/r" } });
  assert.equal(r.stdout.trim(), "unknown", "no gh on PATH");
  assert.equal(r.status, 0, "advisory: never a non-zero exit");
});
