#!/usr/bin/env node
// check-state.mjs — the PR body's verification lines in one call: the local floor's verdict and the not-run groups.
// @doc PR-body verification state: newest tooling-fast log verdict (fresh or stale vs HEAD) + browser groups not run.
// @skill check-changes
//
//   node tools/ci/check-state.mjs           # `floor: …` and `not run: …` lines, ready to paste
//   node tools/ci/check-state.mjs --json    # { floor: { verdict, log, fresh } | null, groups: [..], reason }
//
// Why (skill-creator review 2026-12-12, check-changes): the PR body's "Verified" and "Not run" lines were assembled
// from two reads every push: the closing `= …` line of the newest tooling-fast log in artifacts/logs/ and
// `node tools/ci/pick-tests.mjs --json`'s groups (browser groups run on the PR, never locally: AGENTS.md rule 5).
// A floor log older than the HEAD commit is printed as stale, never as evidence. Read-only; runs no test. Exit 0, 2 usage.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseVerdict } from "./session-status.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE = "usage: node tools/ci/check-state.mjs [--json]   # floor verdict + not-run browser groups for the PR body";

/** Newest log whose name holds `tooling-fast` → { log, verdict, fresh } | null. Pure over [{ log, mtimeMs, verdict }]. */
export function floorState(logs, headMs) {
  const l = logs.filter((x) => /tooling-fast/.test(x.log)).sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
  return l ? { log: l.log, verdict: l.verdict || "running (no closing line)", fresh: l.mtimeMs >= headMs } : null;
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
  const logs = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".log")).map((f) => {
    const abs = path.join(dir, f);
    return { log: `artifacts/logs/${f}`, mtimeMs: fs.statSync(abs).mtimeMs, verdict: parseVerdict(fs.readFileSync(abs, "utf8")) };
  }) : [];
  const pt = spawnSync(process.execPath, [path.join(ROOT, "tools/ci/pick-tests.mjs"), "--json"], { cwd: ROOT, encoding: "utf8", timeout: 110_000 });
  let picked = { groups: [], reason: `pick-tests exit ${pt.status}` };
  try { picked = JSON.parse(pt.stdout); } catch { /* keep the exit reason */ }
  const floor = floorState(logs, headMs), groups = picked.groups || [];
  if (argv.includes("--json")) log(JSON.stringify({ sha, floor, groups, reason: picked.reason || null }, null, 1));
  else stateLines({ floor, groups, sha }).forEach((l) => log(l));
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
