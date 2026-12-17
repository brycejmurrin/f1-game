// #9291 m2: one `gh` CLI transport (tools/lib/gh-cli.mjs). The wrappers are argument-identical to the raw
// spawnSync / execFileSync / execFile calls they replaced (only `encoding: "utf8"` is defaulted), checked here with a
// fake transport; a count pins the raw `gh` spawns left in tools/ to the PROTECTED files that keep them.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { ghApiText, ghExec, ghExecAsync, ghSpawn } from "../../tools/lib/gh-cli.mjs";
import { isProtectedConfigPath } from "../../tools/ci/merge-gate.mjs";
import { ROOT } from "../helpers/root.mjs";

const fake = (ret) => {
  const calls = [];
  const run = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return typeof ret === "function" ? ret() : ret; };
  return { run, calls };
};

test("ghSpawn and ghExec call gh with the caller's argv and options, utf8 by default", () => {
  const s = fake({ status: 0, stdout: "ok" });
  assert.deepEqual(ghSpawn(["pr", "list"], { cwd: "/r" }, s.run), { status: 0, stdout: "ok" });
  assert.deepEqual(s.calls, [{ cmd: "gh", args: ["pr", "list"], opts: { encoding: "utf8", cwd: "/r" } }]);
  const e = fake("out");
  const stdio = ["ignore", "pipe", "pipe"];
  assert.equal(ghExec(["api", "x"], { stdio, timeout: 60000, maxBuffer: 7, input: "in" }, e.run), "out");
  assert.deepEqual(e.calls, [{ cmd: "gh", args: ["api", "x"], opts: { encoding: "utf8", stdio, timeout: 60000, maxBuffer: 7, input: "in" } }]);
  const d = fake("x");
  ghSpawn(["--version"], undefined, d.run);
  assert.deepEqual(d.calls[0].opts, { encoding: "utf8" });
});

test("ghExec rethrows the transport's error unchanged (callers read e.stderr)", () => {
  const err = Object.assign(new Error("Command failed"), { stderr: "HTTP 404\n", status: 1 });
  assert.throws(() => ghExec(["api", "x"], {}, () => { throw err; }), (e) => e === err);
});

test("ghApiText prefixes api and returns stdout only on exit 0", () => {
  const ok = fake({ status: 0, stdout: "{}" });
  assert.equal(ghApiText(["repos/o/r", "--paginate"], { maxBuffer: 64 << 20 }, ok.run), "{}");
  assert.deepEqual(ok.calls, [{ cmd: "gh", args: ["api", "repos/o/r", "--paginate"], opts: { encoding: "utf8", maxBuffer: 64 << 20 } }]);
  assert.equal(ghApiText(["x"], {}, () => ({ status: 1, stdout: "partial" })), null);
  assert.equal(ghApiText(["x"], {}, () => ({ status: null, error: new Error("ENOENT") })), null);
});

test("ghExecAsync passes through and resolves/rejects like execFile", async () => {
  const a = fake(Promise.resolve({ stdout: "s", stderr: "" }));
  const ctl = new AbortController();
  assert.deepEqual(await ghExecAsync(["api", "y"], { cwd: "/r", signal: ctl.signal, env: { K: "v" } }, a.run), { stdout: "s", stderr: "" });
  assert.deepEqual(a.calls, [{ cmd: "gh", args: ["api", "y"], opts: { encoding: "utf8", cwd: "/r", signal: ctl.signal, env: { K: "v" } } }]);
  const err = new Error("boom");
  await assert.rejects(ghExecAsync([], {}, () => Promise.reject(err)), (e) => e === err);
});

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(mjs|cjs|js)$/.test(e.name)) yield p;
  }
}

// The raw `gh` spawns that stay. Shrink-only: moving one onto gh-cli.mjs removes its row here.
// PROTECTED files (isProtectedConfigPath), which this carve may not edit:
const PROTECTED_RAW = {
  "tools/ci/github-token.mjs": 1,   // `gh auth token`: github-api.mjs's own token source
  "tools/ci/lib/land-ci-evidence.mjs": 1, // read-only API transport for Post's one-file immutable checkout
  "tools/ci/merge-train.mjs": 2,    // `gh run download`, job logs
};
// Scripts a workflow runs ALONE, so they may import nothing: pages-rearm and tip-alarm from a one-file sparse checkout
// (pages.yml, pages-red-tip.yml, tip-alarm.yml), dropped-group-runs by its own contract (dropped-group-runs.test.mjs:
// "the file alone, no other repo file").
const STANDALONE_RAW = {
  "tools/ci/dropped-group-runs.mjs": 1,
  "tools/ci/pages-rearm.mjs": 1,
  "tools/ci/tip-alarm.mjs": 1,
};
const ALLOWED = { ...PROTECTED_RAW, ...STANDALONE_RAW };

test("raw gh spawns in tools/ are only the PROTECTED and standalone rows; everything else uses tools/lib/gh-cli.mjs", () => {
  // \s* spans a newline: `execFileSync(\n  "gh",` counts too.
  const RAW = /\b(?:spawn|spawnSync|execFile|execFileSync|execSync|exec|execFileP)\(\s*["'`]gh["'`]/g;
  const found = {};
  for (const file of walk(path.join(ROOT, "tools"))) {
    const rel = path.relative(ROOT, file).split(path.sep).join("/");
    if (rel === "tools/lib/gh-cli.mjs") continue;
    const n = [...readFileSync(file, "utf8").matchAll(RAW)].length;
    if (n) found[rel] = n;
  }
  assert.deepEqual(found, ALLOWED, "route new gh calls through tools/lib/gh-cli.mjs");
  for (const rel of Object.keys(PROTECTED_RAW)) assert.ok(isProtectedConfigPath(rel), `${rel} is not PROTECTED: move it onto gh-cli.mjs`);
});

test("ghApiText names a 401 once per process: one line, not one per call (#12854)", async () => {
  const { ghAuthExpired, resetAuthWarning } = await import("../../tools/lib/gh-cli.mjs");
  const { AUTH_EXPIRED_HINT: libHint } = await import("../../tools/lib/gh-cli.mjs");
  const { AUTH_EXPIRED_HINT: apiHint } = await import("../../tools/ci/github-api.mjs");
  assert.equal(libHint, apiHint, "one wording in both doors");
  const dead = () => ({ status: 1, stdout: "", stderr: "gh: Bad credentials (HTTP 401)\n" });
  const said = [];
  resetAuthWarning();
  assert.equal(ghApiText(["x"], {}, dead, (s) => said.push(s)), null);
  assert.equal(ghApiText(["y"], {}, dead, (s) => said.push(s)), null);
  assert.deepEqual(said, ["= gh token expired: use the connector or hand off (HTTP 401)"]);
  assert.equal(ghAuthExpired({ status: 1, stderr: "HTTP 404" }), false);
  assert.equal(ghAuthExpired({ status: 0, stderr: "HTTP 401" }), false);
  resetAuthWarning();
});
