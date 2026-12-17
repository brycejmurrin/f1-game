#!/usr/bin/env node
// orch-cycle.mjs — the orchestrator's cycle reads, all at once, as ONE background job.
// @doc Cycle reads in parallel: one log per step, one filtered summary when all are done.
// @skill dispatcher
//
//   node tools/ci/orch-cycle.mjs [--sessions <list_sessions page>[,<page>…] [<page>…]]… [--only a,b] [--timeout <s>] [--dir <d>]
//   (every page of list_sessions {mine:true}: repeat the flag, list pages after it, or comma-join them; each one
//   reaches every step that reads sessions, #12827 T3)
//   node tools/ci/orch-cycle.mjs --list
//
// Why (Bryce, 2026-12-14 21:26Z: "I feel like the orchestrator is blocked too much by commands, can we try running
// more commands in background?"): run one after another in the foreground, the FULL/LIGHT reads (pr-board,
// land-stall, needs-sync, status-board) each take 1 to 5 minutes, and two of them hit the 2-minute foreground
// limit in one cycle. These reads are independent GETs, so this runs them in parallel, writes each one's full
// output to `<dir>/<step>.log` and prints only the lines a routine acts on. Run it with Bash `run_in_background`
// and act on its completion notice. Read-only: every step is a read (orch-restore --bus-only writes only its
// scratch/ cache, status-board its scratch/ page).
// Exit: 0 every step ran (exit 0, or 1 with its `= ` verdict line: "lines to act on"), 2 usage, 3 a step failed
// (exit > 1, exit 1 with no verdict line: a crash or a gh HTTP error, or the gh tip read exiting non-zero) or timed out.
// Steps run from the repo root whatever the cwd; a relative --dir is under the repo root too.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";
import { mergeLabel } from "./lib/merge-status.mjs";

export const DEFAULT_DIR = "artifacts/logs/orch-cycle";
export const DEFAULT_TIMEOUT_S = 900;
/** Seconds between the timeout's SIGTERM and the SIGKILL that follows if the step is still alive. */
export const KILL_GRACE_S = 10;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE = "usage: node tools/ci/orch-cycle.mjs [--sessions <page>…] [--only a,b] [--timeout <s>] [--dir <d>] | --list | --help\n" +
  "  runs the orchestrator cycle reads in parallel (run it with Bash run_in_background); one log per step under --dir,\n" +
  "  then one summary block per step with only the lines a routine acts on. Exit 0 ran, 2 usage, 3 a step failed.";
const DEPLOY = DEPLOY_BRANCH;
const TIP_JQ = '.check_runs[] | select(.conclusion != "success" and .conclusion != "skipped" and .conclusion != "neutral") | "\\(.name) \\(.status) \\(.conclusion)"';

/** The steps, in routines.md order. `sessions` are saved list_sessions pages; every pr-board read gets all of them
 *  (prboard: OWNER-GONE and coverage; gates: ownerlessDraft). Pure. */
export function cycleSteps(sessions = []) {
  const s = sessions.flatMap((f) => ["--sessions", f]);
  return [
    { name: "tip", cmd: "gh", args: ["api", `repos/brycejmurrin/f1-game/commits/${DEPLOY}/check-runs?per_page=100`, "--jq", TIP_JQ] },
    { name: "bus", cmd: "node", args: ["tools/ci/orch-restore.mjs", "--bus-only"] },
    { name: "prboard", cmd: "node", args: ["tools/ci/pr-board.mjs", "--brief", ...s] },
    { name: "stall", cmd: "node", args: ["tools/ci/land-stall.mjs"] },
    // Each land PR's merge gate, from the `gate` commit status pr-board reads (one board read for every PR), never a
    // per-PR `merge-gate --pr` (60–163 s each; 3 reads lost to exit 143 in one cycle, retro #11889 R14).
    { name: "gates", cmd: "node", args: ["tools/ci/pr-board.mjs", "--json", ...s] },
    { name: "carry", cmd: "node", args: ["tools/ci/config-carry.mjs"] },
    { name: "sync", cmd: "node", args: ["tools/ci/needs-sync.mjs", "--all-land"] },
    { name: "deploy", cmd: "node", args: ["tools/ci/deploy.mjs", "--train"] },
    { name: "status", cmd: "node", args: ["tools/ci/status-board.mjs"] },
  ];
}

/** Lines a routine acts on (the verbs routines.md names), plus `= ` tallies. Pure. */
const ACT = /\b(RED|LAND-STALL|TRAIN-IDLE|LAND-QUEUE|STALE-GATE|CONFIG-VOID|NEEDS-ORCH|OWNER-GONE|OWNER-UNKNOWN|UNOWNED-DEAD|RETRIGGER|REFUSED|ARM-RACE|FOREIGN-LAPSED|tip-crossed|conflict|carry (routine|protected)|re-read|admit \d+|failure|in_progress|pending)\b/;
export function actLines(name, text, max = 20) {
  if (name === "gates") return gateLines(text, { max });
  const lines = String(text).split("\n").filter((l) => l.trim());
  // The tip step prints only non-green checks: every line counts.
  const keep = name === "tip" ? lines : lines.filter((l) => l.startsWith("= ") || ACT.test(l));
  return keep.length > max ? [...keep.slice(0, max), `… ${keep.length - max} more in the log`] : keep;
}

/** The `gates` step: `pr-board --json` → one `GATE #n <state age @tip> [flags]` line per `land` PR (its newest `gate`
 *  status and merge flags: STALE, REFUSED, ARM-RACE, CLEAN-UNARMED), then `= gates <k> land PR(s) (<j> flagged)`.
 *  The pr-board row carries the same mergeStatus/mergeFlags its --brief `merge=` column prints. Unparsable output → one `= gates unreadable: …` line, which `failed` counts as a failure. Pure. */
export function gateLines(text, { max = 20, now = Date.now() } = {}) {
  let rows;
  // The log holds stderr too (a degraded-read note): read only the JSON object.
  const t = String(text), start = t.search(/^\{/m);
  try { rows = JSON.parse(t.slice(start < 0 ? 0 : start, t.lastIndexOf("}") + 1)).rows; } catch (e) { return [`= gates unreadable: ${String(e?.message || e).slice(0, 80)}`]; }
  if (!Array.isArray(rows)) return ["= gates unreadable: no rows[]"];
  const land = rows.filter((r) => r?.land);
  const lines = land.map((r) => {
    const flags = [r.readError && `read error: ${r.readError}`, ...(r.mergeFlags || []), r.hold && "HOLD", r.armed && "armed"].filter(Boolean);
    return `GATE #${r.number} ${mergeLabel(r.merge, now)}${r.merge?.rows?.length ? ` rows=${r.merge.rows.join(",")}` : ""}${flags.length ? ` | ${flags.join("; ")}` : ""}`;
  });
  const flagged = land.filter((r) => r.readError || (r.mergeFlags || []).length).length;
  const kept = lines.length > max ? [...lines.slice(0, max), `… ${lines.length - max} more in the log`] : lines;
  return [...kept, `= gates ${land.length} land PR(s) (${flagged} flagged)`];
}

/** One step's summary block. Pure. */
export function summarize({ name, code, secs, timedOut, text, log }) {
  const head = `### ${name} exit=${timedOut ? "TIMEOUT" : code} ${secs}s → ${log}`;
  const body = actLines(name, text);
  return [head, ...(body.length ? body : name === "tip" ? ["(tip green)"] : [])].join("\n");
}

/** Did a step fail? Exit 1 is "lines to act on" only when the step printed its `= ` verdict line; the gh tip read
 *  has no verdict line, so any non-zero exit fails it. Pure. */
export function failed({ name, code, timedOut, text }) {
  if (timedOut || code > 1) return true;
  if (name === "gates") return code !== 0 || /^= gates unreadable/.test(gateLines(text).at(-1));
  if (code !== 1) return false;
  return name === "tip" || !/^= /m.test(String(text));
}

/** Run one step, its stdout and stderr to `<dir>/<name>.log`; resolves exactly once (a failed spawn fires both
 *  `error` and `close`). */
export function run(step, dir, timeoutS, { graceS = KILL_GRACE_S } = {}) {
  return new Promise((resolve) => {
    const log = path.join(dir, `${step.name}.log`);
    const out = fs.openSync(log, "w");
    const t0 = Date.now();
    const child = spawn(step.cmd, step.args, { cwd: ROOT, stdio: ["ignore", out, out] });
    let timedOut = false, settled = false, killer = null;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killer = setTimeout(() => child.kill("SIGKILL"), graceS * 1000);
    }, timeoutS * 1000);
    const done = (code, note) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); clearTimeout(killer);
      if (note) fs.writeSync(out, note);
      fs.closeSync(out);
      resolve({ name: step.name, code, timedOut, secs: Math.round((Date.now() - t0) / 1000), log, text: fs.readFileSync(log, "utf8") });
    };
    child.on("error", (e) => done(127, `orch-cycle: ${e.message}\n`));
    child.on("close", (code) => done(code ?? 1));
  });
}

/** The saved pages one `--sessions` takes at argv[i]: `--sessions=a,b`, or the value after it plus every following
 *  non-flag argument, each split on commas. Returns { pages, next } (next = the last index consumed); a flag with
 *  no value gives pages [""] so the caller's usage check fires. Pure. */
export function sessionPages(argv, i) {
  const a = argv[i];
  const split = (v) => String(v).split(",").map((p) => p.trim());
  if (a.startsWith("--sessions=")) return { pages: split(a.slice(11)), next: i };
  const vals = [];
  let j = i + 1;
  for (; j < argv.length && !argv[j].startsWith("--"); j++) vals.push(...split(argv[j]));
  return { pages: vals.length ? vals : [""], next: j - 1 };
}

export async function main(argv) {
  const sessions = [];
  let only = null, dir = DEFAULT_DIR, timeoutS = DEFAULT_TIMEOUT_S;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--sessions" || a.startsWith("--sessions=")) { const { pages, next } = sessionPages(argv, i); sessions.push(...pages); i = next; }
    else if (a === "--only") only = new Set(String(argv[++i]).split(","));
    else if (a === "--dir") dir = argv[++i];
    else if (a === "--timeout") timeoutS = Number(argv[++i]);
    else if (a === "--list") { console.log(cycleSteps().map((s) => `${s.name}: ${s.cmd} ${s.args.join(" ")}`).join("\n")); return 0; }
    else if (a === "--help" || a === "-h") { console.log(USAGE); return 0; }
    else { console.error(USAGE); return 2; }
  }
  if (!(timeoutS > 0) || sessions.some((f) => !f)) { console.error("orch-cycle: bad --timeout or --sessions"); return 2; }
  const steps = cycleSteps(sessions).filter((s) => !only || only.has(s.name));
  if (!steps.length) { console.error(`orch-cycle: no step matches --only (steps: ${cycleSteps().map((s) => s.name).join(",")})`); return 2; }
  dir = path.resolve(ROOT, dir);
  fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  const results = await Promise.all(steps.map((s) => run(s, dir, timeoutS)));
  for (const r of results) console.log(summarize(r));
  const bad = results.filter(failed);
  console.log(`= orch-cycle ${results.length} step(s) in ${Math.round((Date.now() - t0) / 1000)}s; ${bad.length ? `failed: ${bad.map((r) => r.name).join(",")}` : "all ran"}`);
  return bad.length ? 3 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
