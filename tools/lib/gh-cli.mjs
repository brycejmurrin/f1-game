// @doc The one `gh` CLI transport for the unprotected tools: thin wrappers over spawnSync / execFileSync / execFile.
/**
 * gh-cli.mjs — every unprotected tool that shells out to `gh` goes through here (#9291 m2, #6456 row 2).
 *
 * The wrappers are argument-identical to the raw calls they replaced: `encoding: "utf8"` is the only default and
 * every other option (stdio, input, timeout, maxBuffer, cwd, env, signal) passes through unchanged, so each caller
 * keeps its own exit handling. `run` is injectable for unit tests (a fake transport).
 *
 *   ghSpawn(args, opts)      spawnSync("gh", args, …)        → the spawnSync result ({status, stdout, stderr, error})
 *   ghExec(args, opts)       execFileSync("gh", args, …)     → stdout; throws execFileSync's error on a non-zero exit
 *   ghExecAsync(args, opts)  promisify(execFile)("gh", …)    → {stdout, stderr}; rejects like execFile
 *   ghApiText(args, opts)    ghSpawn(["api", ...args], …)    → stdout when gh exited 0, else null
 *
 * NOT here (PROTECTED, isProtectedConfigPath in tools/ci/merge-gate.mjs): tools/ci/merge-train.mjs and
 * tools/ci/github-token.mjs keep their raw spawns; tools/ci/github-api.mjs is a curl client, not a gh one.
 * tests/unit/gh-cli.test.mjs pins the raw `gh` spawns that remain.
 */
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export function ghSpawn(args, opts = {}, run = spawnSync) {
  return run("gh", args, { encoding: "utf8", ...opts });
}

export function ghExec(args, opts = {}, run = execFileSync) {
  return run("gh", args, { encoding: "utf8", ...opts });
}

export function ghExecAsync(args, opts = {}, run = execFileAsync) {
  return run("gh", args, { encoding: "utf8", ...opts });
}

export function ghApiText(args, opts = {}, run = spawnSync) {
  const r = ghSpawn(["api", ...args], opts, run);
  return r.status === 0 ? r.stdout : null;
}
