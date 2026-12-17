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
 *   ghApiText(args, opts)    ghSpawn(["api", ...args], …)    → stdout when gh exited 0, else null; a 401 also prints
 *                            AUTH_EXPIRED_HINT once per process on stderr (#12854)
 *   ghAuthExpired(r)         true when a gh spawn result failed on a 401 (HTTP 401 / Bad credentials)
 *
 * NOT here (PROTECTED, isProtectedConfigPath in tools/ci/merge-gate.mjs): tools/ci/merge-train.mjs and
 * tools/ci/github-token.mjs keep their raw spawns; tools/ci/github-api.mjs is a curl client, not a gh one.
 * tests/unit/gh-cli.test.mjs pins the raw `gh` spawns that remain.
 */
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { promisify } from "node:util";

/** github-api.mjs's AUTH_EXPIRED_HINT, copied: tools/lib imports no CLI directory (tools-lib-layering test); the
 *  gh-cli test pins the two equal. */
export const AUTH_EXPIRED_HINT = "token expired: use the connector or hand off";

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

/** True when a `gh` spawn result failed on a 401: the token died mid-session (hunt #12743 row 2). Pure. */
export function ghAuthExpired(r) {
  return Boolean(r && r.status !== 0 && /\bHTTP 401\b|Bad credentials|gh auth login/i.test(String(r.stderr || "")));
}

let authWarned = false;
/** Test seam: forget that the 401 line was printed. */
export function resetAuthWarning() { authWarned = false; }

export function ghApiText(args, opts = {}, run = spawnSync, warn = (s) => process.stderr.write(`${s}\n`)) {
  const r = ghSpawn(["api", ...args], opts, run);
  if (r.status === 0) return r.stdout;
  // One line per process, not one per call: a dead token otherwise cascades an error per read.
  if (ghAuthExpired(r) && !authWarned) { authWarned = true; warn(`= gh ${AUTH_EXPIRED_HINT} (HTTP 401)`); }
  return null;
}
