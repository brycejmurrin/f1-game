// clean-env — a unit test never hands a spawned tool the CI runner's GitHub Actions context (#8547).
//
// Train #8547 went red on change-driver-tools W6 while PR #8526 was green: the test spawned
// tooling-fast.mjs --print-scope with `{ ...process.env, PATH }`, and on the train the runner's
// GITHUB_HEAD_REF (train/…) changed the scope the tool printed. tests/helpers/clean-env.mjs drops every
// runner variable; this file pins what it drops and fails any tests/unit or tests/helpers file that copies
// raw process.env into a child's env again.
//
// Run: node --test tests/unit/clean-env.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv, isRunnerEnv, RUNNER_ENV_PREFIXES } from "../helpers/clean-env.mjs";

test("cleanEnv drops the runner's event context and keeps everything else", () => {
  const base = {
    PATH: "/bin", HOME: "/h", CI: "true", GH_TOKEN: "x", GIT_AUTHOR_NAME: "t", APEX_MCP_MOCK: "1",
    GITHUB_HEAD_REF: "train/x", GITHUB_BASE_REF: "deploy", GITHUB_EVENT_NAME: "pull_request",
    GITHUB_REF: "refs/pull/1/merge", GITHUB_ACTIONS: "true", GITHUB_OUTPUT: "/o", RUNNER_TEMP: "/t",
    RUNNER_OS: "Linux", ACTIONS_RUNTIME_TOKEN: "s",
  };
  assert.deepEqual(cleanEnv({}, base),
    { PATH: "/bin", HOME: "/h", CI: "true", GH_TOKEN: "x", GIT_AUTHOR_NAME: "t", APEX_MCP_MOCK: "1" });
  assert.deepEqual(RUNNER_ENV_PREFIXES, ["GITHUB_", "RUNNER_", "ACTIONS_"]);
  assert.equal(isRunnerEnv("GITHUB_TOKEN"), true);
  assert.equal(isRunnerEnv("GH_TOKEN"), false);
});

test("a variable a test sets explicitly survives, and the caller's env is not mutated", () => {
  const base = { PATH: "/bin", GITHUB_HEAD_REF: "train/x" };
  const env = cleanEnv({ GITHUB_EVENT_NAME: "schedule", GITHUB_OUTPUT: "/out", PATH: "/fake:/bin" }, base);
  assert.deepEqual(env, { PATH: "/fake:/bin", GITHUB_EVENT_NAME: "schedule", GITHUB_OUTPUT: "/out" });
  assert.deepEqual(base, { PATH: "/bin", GITHUB_HEAD_REF: "train/x" });
});

test("cleanEnv defaults to process.env and returns a fresh object", () => {
  const a = cleanEnv(), b = cleanEnv();
  assert.notEqual(a, process.env);
  assert.notEqual(a, b);
  assert.equal(a.PATH, process.env.PATH);
  for (const k of Object.keys(a)) assert.equal(isRunnerEnv(k), false, k);
});

// The guard: raw process.env copied into a child's env. A comment line is prose; a line that must copy
// process.env for another reason (save/restore around an in-process call) says so with `raw-env-ok: <why>`.
const RAW = [
  /\.\.\.process\.env(?![\w.$[])/,
  /\benv:\s*process\.env(?![\w.$[])/,
  /Object\.assign\(\{\},\s*process\.env\b/,
  /Object\.entries\(process\.env\)/,
];
const SCANNED = ["tests/unit", "tests/helpers"];
const SELF = new Set(["tests/helpers/clean-env.mjs", "tests/unit/clean-env.test.mjs"]);

function rawEnvSites(rel, src) {
  const hits = [];
  src.split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line) || line.includes("raw-env-ok:")) return;
    if (RAW.some((rx) => rx.test(line))) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 140)}`);
  });
  return hits;
}

test("the guard's patterns catch every raw-env spelling and pass the clean ones", () => {
  const bad = [
    "spawnSync(t, a, { env: { ...process.env, X: 1 } })",
    "execFileSync(t, a, { env: process.env })",
    "{ env: Object.assign({}, process.env, { A: 1 }) }",
    "env: Object.fromEntries(Object.entries(process.env).filter(f))",
  ];
  const good = [
    "spawnSync(t, a, { env: cleanEnv({ X: 1 }) })",
    "PATH: `${dir}:${process.env.PATH}`",
    "const home = process.env.HOME;",
    "// leaks through `...process.env` (prose)",
    "const saved = { ...process.env }; // raw-env-ok: in-process save/restore",
  ];
  for (const l of bad) assert.equal(rawEnvSites("x", l).length, 1, l);
  for (const l of good) assert.deepEqual(rawEnvSites("x", l), [], l);
});

test("no tests/unit or tests/helpers file hands a child raw process.env", () => {
  const hits = [];
  for (const dir of SCANNED) {
    for (const name of fs.readdirSync(path.join(ROOT, dir)).sort()) {
      if (!/\.(mjs|cjs|js)$/.test(name)) continue;
      const rel = `${dir}/${name}`;
      if (SELF.has(rel)) continue;
      hits.push(...rawEnvSites(rel, fs.readFileSync(path.join(ROOT, rel), "utf8")));
    }
  }
  assert.deepEqual(hits, [], "spawn with cleanEnv() from tests/helpers/clean-env.mjs, not raw process.env "
    + "(a runner's GITHUB_* context leaks into the tool under test, #8547):\n" + hits.join("\n"));
});
