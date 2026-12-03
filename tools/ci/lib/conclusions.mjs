// @ts-check
/**
 * @doc Named sets of GitHub Actions conclusions that count as red, one per meaning, each with its reason.
 *
 * #7408 row 1: the same "red" set was hand-written in nine places with three variants, and the variants disagreed
 * silently (`startup_failure` red on the board, not in ci-watch). This file RECORDS each meaning; it does not
 * unify them. A caller picks the set whose reason matches its question.
 *
 * Callers that run from a one-file sparse checkout cannot import this file and keep an inline literal that
 * tests/unit/ci-conclusions.test.mjs pins to the named set here: tools/ci/tip-alarm.mjs and tools/ci/pages-rearm.mjs
 * (RED). Protected callers still carry their own copy until Bryce's tap moves them (lib/deploy-tip.mjs,
 * merge-gate.mjs, merge-train.mjs, ready-gate.mjs; #8021).
 */

/** A read-only set: `has`, `size` and iteration. `Object.freeze` on a Set does not stop `add`, and one shared set
 *  that a caller mutates would change every other caller's verdict. */
const readOnly = (values) => {
  const s = new Set(values);
  return Object.freeze({ has: (v) => s.has(v), size: s.size, [Symbol.iterator]: () => s.values() });
};

/** A run or job that ran and did not pass (`failure`), hit its time cap (`timed_out`), or never started because the
 *  workflow or its runner could not be set up (`startup_failure`). `cancelled` is not red: a designed cancel (a newer
 *  run in the group replaced it) has no verdict (AGENTS.md rule 8). The board, needs-sync, tip-alarm, pages-rearm. */
export const RED = readOnly(["failure", "timed_out", "startup_failure"]);

/** A JOB that failed on its own: `failure` or `timed_out`. `startup_failure` is left out because GitHub reports it on
 *  a workflow run, not on its jobs (a run that never started has no jobs to read), so on job rows this set and RED
 *  agree. ci-watch's failing-job list and step lookup, remote-group's shard tally, reuse-draft-selected's
 *  "clean cancel" test. */
export const FAILED_JOB = readOnly(["failure", "timed_out"]);

/** RED plus `action_required`: a run waiting on an approval will not finish by itself, so a waiter must stop on it
 *  too. pr-wait. */
export const STOPS_WAIT = readOnly([...RED, "action_required"]);

/** @param {string | null | undefined} conclusion @param {{ has(v: string): boolean }} [set] RED by default */
export const isRed = (conclusion, set = RED) => set.has(String(conclusion || ""));
