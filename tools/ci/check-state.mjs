#!/usr/bin/env node
// check-state.mjs — the PR body's verification lines in one call: the local floor's verdict and the not-run groups.
// @doc PR-body verification state: newest tooling-fast log verdict (fresh or stale vs HEAD) + browser groups not run.
// @skill check-changes
//
//   node tools/ci/check-state.mjs           # `floor: …` and `not run: …` lines, ready to paste
//   node tools/ci/check-state.mjs --json    # { floor: { verdict, log, fresh } | null, groups: [browser group names], reason }
//
// Why (skill-creator review 2026-12-12, check-changes): the PR body's "Verified" and "Not run" lines were assembled
// from two reads every push: the closing `= …` line of the branch's floor log (artifacts/logs/floor-<branch>.log, or
// a newer hand-named tooling-fast*.log) and `node tools/ci/pick-tests.mjs --json`'s groups, kept to the browser ones
// (they run on the PR, never locally: AGENTS.md rule 5; node groups are the floor's). Skill audit 2026-12-14: the
// line printed `[object Object]` per group and read a `--await` wrapper stub instead of the floor log.
// A floor log older than the HEAD commit is printed as stale, never as evidence. Read-only; runs no test. Exit 0, 2 usage.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseVerdict } from "./session-status.mjs";
import { floorLogPath } from "./tooling-fast.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE = "usage: node tools/ci/check-state.mjs [--json]   # floor verdict + not-run browser groups for the PR body";

/** The `log=` a `--await` / `--bg` wrapper stub names (the floor log it waits on), else null. Pure. */
export function stubTarget(text) {
  const m = String(text).match(/^\[tooling-fast\] --(?:await|bg)\b.*\blog=(\S+)/m);
  return m ? m[1] : null;
}

/** The floor evidence → { log, verdict, fresh } | null. Pure over [{ log, mtimeMs, verdict, pointsTo? }]: the newest of
 * this branch's `floor-<branch>.log` (loop step 3 writes it) and any hand-named `tooling-fast*.log`. A wrapper stub
 * that points at another log is never the evidence, and another branch's floor log never counts. */
export function floorState(logs, headMs, branchLog = null) {
  const l = logs.filter((x) => (x.log === branchLog || /(?:^|\/)tooling-fast[^/]*\.log$/.test(x.log))
    && (!x.pointsTo || x.pointsTo === x.log)).sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
  return l ? { log: l.log, verdict: l.verdict || "running (no closing line)", fresh: l.mtimeMs >= headMs } : null;
}

/** pick-tests --json `groups` ([{ group, script, because }]) → the browser group names (tests/groups.json kind). Pure. */
export function browserGroups(picked, groupDefs) {
  return (picked || []).map((g) => g?.group).filter((n) => n && groupDefs[`test:${n}`]?.kind === "browser");
}

/** The two paste-ready lines. Pure. */
export function stateLines({ floor, groups, sha }) {
  const f = !floor ? "floor: none (run node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --await)"
    : `floor: ${floor.verdict} (${floor.log}${floor.fresh ? `, after ${sha}` : `, STALE: older than ${sha}`})`;
  return [f, `not run: ${groups.length ? `${groups.join(", ")} (browser groups; CI runs them on the PR)` : "none (no browser group selected)"}`];
}

export function main(argv, { log = console.log } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  if (argv.some((a) => a !== "--json")) { log(USAGE); return 2; }
  const git = (...a) => (spawnSync("git", a, { cwd: ROOT, encoding: "utf8" }).stdout || "").trim();
  const sha = git("rev-parse", "--short=8", "HEAD"), headMs = Number(git("log", "-1", "--format=%ct")) * 1000 || 0;
  const dir = path.join(ROOT, "artifacts/logs");
  const branchLog = path.relative(ROOT, floorLogPath(git("rev-parse", "--abbrev-ref", "HEAD") || "HEAD", dir));
  const logs = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".log")).map((f) => {
    const abs = path.join(dir, f), text = fs.readFileSync(abs, "utf8");
    return { log: `artifacts/logs/${f}`, mtimeMs: fs.statSync(abs).mtimeMs, verdict: parseVerdict(text), pointsTo: stubTarget(text) };
  }) : [];
  const pt = spawnSync(process.execPath, [path.join(ROOT, "tools/ci/pick-tests.mjs"), "--json"], { cwd: ROOT, encoding: "utf8", timeout: 110_000 });
  let picked = { groups: [], reason: `pick-tests exit ${pt.status}` };
  try { picked = JSON.parse(pt.stdout); } catch { /* keep the exit reason */ }
  const defs = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8")).groups;
  const floor = floorState(logs, headMs, branchLog), groups = browserGroups(picked.groups, defs);
  if (argv.includes("--json")) log(JSON.stringify({ sha, floor, groups, reason: picked.reason || null }, null, 1));
  else stateLines({ floor, groups, sha }).forEach((l) => log(l));
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
