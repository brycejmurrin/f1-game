#!/usr/bin/env node
// shepherd-state.mjs — the PR shepherd's per-cycle bookkeeping: candidates from the board, reviewed heads, one gate row.
// @doc PR shepherd cycle helper: unreviewed green drafts, record a reviewed head, gate one PR (ready-gate + merge-gate).
// @skill fleet
//
//   node tools/ci/shepherd-state.mjs candidates --board scratch/reviewer/board.json [--max 4]   # green drafts not reviewed at their head
//   node tools/ci/shepherd-state.mjs record 11200 <head sha>                                   # write it into scratch/reviewer/state.json
//   node tools/ci/shepherd-state.mjs gate 11200                                                # one decision row for that PR
//   add --state <file> to use another state file; --json for data
//
// Why (skill-creator review 2026-12-12, PR shepherd): every cycle re-derived by hand the candidate list (open drafts,
// draft CI green, head not in `scratch/reviewer/state.json` `{"<pr>": "<head sha>"}`, oldest green first, at most 4,
// never a train or hold PR) and chained `ready-gate.mjs --pr <n>`, `merge-gate.mjs --pr <n> --trusted` and the
// same-head review check (`reviewCovers` in tools/ci/ship-pr.mjs). This does both; the ship decision and every
// write to GitHub stay the shepherd's (skill fleet references/shepherd.md §Rules). `gate` runs both gates read-only. Exit 0, 2 usage.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { api } from "./github-api.mjs";
import { reviewCovers } from "./ship-pr.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const STATE_FILE = "scratch/reviewer/state.json";
export const MAX_CANDIDATES = 4;
const USAGE = "usage: node tools/ci/shepherd-state.mjs candidates --board <pr-board.json> [--max 4] | record <n> <sha> | gate <n>  [--state <file>] [--json]";

/** pr-board rows + state → candidate rows, oldest green first. Pure. */
export function candidates(rows, state = {}, { max = MAX_CANDIDATES } = {}) {
  return (rows || []).filter((r) => r.draft && r.ci === "success" && !r.hold && !r.trainCar && !/^train\//.test(r.branch || "")
    && state[String(r.number)] !== r.sha)
    .sort((a, b) => String(a.ciAt || "").localeCompare(String(b.ciAt || "")) || a.number - b.number).slice(0, max);
}

/** state + reviewed head → the next state (a new object). Pure. */
export const recorded = (state, n, sha) => ({ ...state, [String(n)]: String(sha) });

/** Gate facts → one decision row. Pure.
 *  @param {{ n:number, sha:string, body:string, readyExit:number|null, mergeLine:string|null, mergeExit:number|null }} f */
export function gateRow({ n, sha, body, readyExit, mergeLine, mergeExit }) {
  const covered = reviewCovers(body, sha);
  const needs = mergeExit === 0 ? null : /\bconfig=(?!ok\b)/.test(mergeLine || "") ? "config-ok" : /\braise=(?!ok\b)/.test(mergeLine || "") ? "ratchet-raise" : null;
  const decision = readyExit !== 0 ? "BLOCK (ready-gate)" : !covered ? "REVIEW (no same-head REVIEW line)" : needs ? `SHIP + NEEDS ${needs}` : mergeExit === 0 ? "SHIP" : "SHIP? (read merge-gate rows)";
  return { n, sha7: String(sha).slice(0, 7), covered, readyExit, mergeExit, mergeLine, decision,
    line: `#${n} ${String(sha).slice(0, 7)} review=${covered ? "covered" : "needed"} ready-gate=${readyExit === 0 ? "ok" : `exit ${readyExit}`} merge-gate=${mergeLine || `exit ${mergeExit}`} → ${decision}` };
}

const readState = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { if (e.code === "ENOENT") return {}; throw e; } };
const node = (args) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", timeout: 280_000 });

export function main(argv, { request = api, log = console.log } = {}) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) { log(USAGE); return argv.length ? 0 : 2; }
  const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const stateFile = path.resolve(ROOT, val("--state") || STATE_FILE), json = argv.includes("--json");
  const [cmd, a1, a2] = argv.filter((a, i) => !a.startsWith("--") && !["--state", "--board", "--max"].includes(argv[i - 1]));
  if (cmd === "candidates") {
    const board = val("--board"), max = Number(val("--max") || MAX_CANDIDATES);
    if (!board || !(max > 0)) { log(USAGE); return 2; }
    const rows = candidates(JSON.parse(fs.readFileSync(board, "utf8")).rows, readState(stateFile), { max });
    if (json) log(JSON.stringify({ candidates: rows.map((r) => ({ number: r.number, sha: r.sha, owner: r.owner, ciAt: r.ciAt })) }, null, 1));
    else { rows.forEach((r) => log(`#${r.number} ${String(r.sha).slice(0, 8)} owner=${r.owner || "-"} green since ${r.ciAt || "?"} — ${r.title || ""}`)); log(`= candidates ${rows.length}`); }
    return 0;
  }
  if (cmd === "record") {
    if (!/^\d+$/.test(a1 || "") || !/^[0-9a-f]{7,40}$/i.test(a2 || "")) { log(USAGE); return 2; }
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(recorded(readState(stateFile), a1, a2), null, 1) + "\n");
    log(`= recorded #${a1} ${a2.slice(0, 8)} in ${path.relative(ROOT, stateFile)}`);
    return 0;
  }
  if (cmd === "gate") {
    if (!/^\d+$/.test(a1 || "")) { log(USAGE); return 2; }
    const p = request(`pulls/${a1}`);
    if (p.error || !p.json?.head) { log(`PR #${a1} unreadable — ${p.error || "no pull"}`); return 3; }
    const rg = node(["tools/ci/ready-gate.mjs", "--pr", a1]), mg = node(["tools/ci/merge-gate.mjs", "--pr", a1, "--trusted"]);
    const mergeLine = `${mg.stdout}\n${mg.stderr}`.split("\n").map((l) => l.trim().replace(/^\[[\w-]+\]\s*/, "")).filter((l) => /^= merge-gate /.test(l)).pop() || null;
    const row = gateRow({ n: Number(a1), sha: p.json.head.sha, body: p.json.body || "", readyExit: rg.status, mergeLine, mergeExit: mg.status });
    log(json ? JSON.stringify(row, null, 1) : row.line);
    return 0;
  }
  log(USAGE); return 2;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
