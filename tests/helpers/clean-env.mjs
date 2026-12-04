// @doc The env a unit test hands a spawned repo tool: process.env minus the CI runner's context (#8547).
// tests/helpers/clean-env.mjs — `cleanEnv(extra)` is `{ ...process.env }` with every GitHub Actions runner
// variable removed (GITHUB_*, RUNNER_*, ACTIONS_*: GITHUB_HEAD_REF, GITHUB_BASE_REF, GITHUB_EVENT_NAME,
// GITHUB_REF, GITHUB_OUTPUT, RUNNER_TEMP, …), then `extra` laid on top, so a test that needs one of them
// sets it explicitly and every other one is absent.
//
// Why: a tool reads the runner's event context to pick its scope (tooling-fast --print-scope reads
// GITHUB_HEAD_REF). A unit test that spawned it with `...process.env` saw a different context on a PR run
// (head `claude/…`) than on a merge-train run (head `train/…`), so train #8547 went red on a test that was
// green on its own PR (change-driver-tools W6). With the context gone, a test answers the same in a
// container, on a PR and on the train.
//
// A guard test (the follow-up slice of #8572, once every file is migrated) fails a tests/unit or tests/helpers file that hands a child raw
// process.env (`...process.env`, `env: process.env`, `Object.assign({}, process.env`,
// `Object.entries(process.env)`); a line that must copy it for another reason (save and restore around an
// in-process call) carries `raw-env-ok: <why>`.

/** Prefixes of the variables a GitHub Actions runner exports into every step. */
export const RUNNER_ENV_PREFIXES = Object.freeze(["GITHUB_", "RUNNER_", "ACTIONS_"]);

/** True for a name the runner sets (and a hermetic child must not inherit). */
export const isRunnerEnv = (name) => RUNNER_ENV_PREFIXES.some((p) => name.startsWith(p));

/** A copy of `base` (default process.env) without the runner's variables, then `extra` on top. */
export function cleanEnv(extra = {}, base = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(base)) if (!isRunnerEnv(k)) out[k] = v;
  return Object.assign(out, extra);
}
