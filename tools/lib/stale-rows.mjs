// stale-rows.mjs — which stale baseline rows a fleet sweep fails on (#2183).
// @doc Which stale baseline rows a fleet sweep fails: all locally, a PR's own circuits on a PR, none on the train (#2183).
// Full description: a cap above the measurement is a lie, but the lie is usually someone ELSE's improvement — a shared
// scenery fix merged elsewhere — and failing it on every PR reddened every geometry PR's full tier for a row it never
// touched (2026-10-15, #2138). On a pull request a stale row fails only for a circuit the diff touches
// (circuitsTouched, the sweeps job's own scoping source), or for every row when the diff edits that baseline file.
// Other stale rows are advisories. Local runs are strict for every row; non-PR CI (train, nightly) is advisory,
// the ratchets.json LOOSE precedent: an improvement never blocks shipping. Growth over a cap fails everywhere,
// and nothing here can raise a cap. Shared by prop-clipping (clip-baseline.json) and scenery-ground-audit
// (scenery-audit-baseline.json). assertNoStale is the same rule for every other shrink-only baseline (a file or name
// list, not circuit rows): strict on a PR and locally, advisory on a merge-train head only (#8080).
// @section runner
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { changedPaths } from "./changed-files.mjs";
import { circuitsTouched, trainHead } from "../ci/select-specs.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function prChangedFiles(env = process.env) {
  try {
    const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const ref = git("merge-base", `origin/${env.GITHUB_BASE_REF}`, "HEAD");
    return { ref, files: changedPaths([ref, "HEAD"]) }   // rename sources included;
  } catch { return null; }
}

/** null = every row strict, else the Set of strict circuit ids. `baselinePath` is repo-relative. */
export function staleStrictIds(baselinePath, env = process.env, changed = () => prChangedFiles(env)) {
  if (!env.GITHUB_EVENT_NAME) return null;
  if (env.GITHUB_EVENT_NAME !== "pull_request") return new Set();
  // A merge train is an ordinary pull_request run on a `train/*` head (select-specs trainHead), so without this the
  // train judged its cars' circuits strictly: a car touching miami.js turned someone else's earlier miami improvement
  // into a red train (trains #8038 and #8064, 2026-12-01, `miami flatCoplanar: baseline 8 but measured 7`). Each car's
  // own PR run already held its circuits strictly; the train is advisory, as the header says.
  if (trainHead(env)) return new Set();
  const diff = changed();
  if (!diff) return null;                 // cannot read the diff: fail safe, strict
  if (diff.files.includes(baselinePath)) return null;
  return new Set(circuitsTouched(diff.files, diff.ref).ids);
}

/** Fail on stale shrink-only rows (a baseline above today's count), except on a merge-train head (select-specs
 *  trainHead). Train #8080 went red on `js/race/pit-lane: baseline 4, now 2` in flag-level-census: car #8003 removed
 *  two compares after the train boarded the census's own baseline, and no car can lower a row from inside a train.
 *  Each car's own PR run held the row strictly (a PR that shrinks a count must lower its baseline); the train only
 *  warns. Never pass growth here: a count over its baseline fails everywhere. */
export function assertNoStale(rows, message, env = process.env, warn = console.warn) {
  if (!rows.length) return;
  if (!trainHead(env)) return assert.deepEqual(rows, [], message);
  const line = `stale baseline (advisory on train head ${env.GITHUB_HEAD_REF}): ${message} — ${rows.join("; ")}`;
  warn(env.GITHUB_ACTIONS === "true" ? `::warning title=stale baseline::${line}` : line);
}
