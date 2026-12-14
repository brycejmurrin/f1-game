#!/usr/bin/env node
// orch-cycle.mjs — the orchestrator's cycle reads, all at once, as ONE background job.
// @doc Cycle reads in parallel: one log per step, one filtered summary when all are done.
// @skill dispatcher
//
//   node tools/ci/orch-cycle.mjs [--sessions <list_sessions page>…] [--only a,b] [--timeout <s>] [--dir <d>]
//   node tools/ci/orch-cycle.mjs --list
//
// Why (Bryce, 2026-12-14 21:26Z: "I feel like the orchestrator is blocked too much by commands, can we try running
// more commands in background?"): run one after another in the foreground, the FULL/LIGHT reads (pr-board,
// land-stall, child-health, status-board) each take 1 to 5 minutes, and two of them hit the 2-minute foreground
// limit in one cycle. These reads are independent GETs, so this runs them in parallel, writes each one's full
// output to `<dir>/<step>.log` and prints only the lines a routine acts on. Run it with Bash `run_in_background`
// and act on its completion notice. Read-only: every step is a read (orch-restore --bus-only writes only its
// scratch/ cache, status-board its scratch/ page).
// Exit: 0 every step exited 0 or 1 (1 = "lines to act on"), 2 usage, 3 a step failed or timed out.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";

export const DEFAULT_DIR = "artifacts/logs/orch-cycle";
export const DEFAULT_TIMEOUT_S = 900;
const USAGE = "usage: node tools/ci/orch-cycle.mjs [--sessions <page>…] [--only a,b] [--timeout <s>] [--dir <d>] | --list | --help\n" +
  "  runs the orchestrator cycle reads in parallel (run it with Bash run_in_background); one log per step under --dir,\n" +
  "  then one summary block per step with only the lines a routine acts on. Exit 0 ran, 2 usage, 3 a step failed.";
const DEPLOY = DEPLOY_BRANCH;
const TIP_JQ = '.check_runs[] | select(.conclusion != "success" and .conclusion != "skipped" and .conclusion != "neutral") | "\\(.name) \\(.status) \\(.conclusion)"';

/** The steps, in routines.md order. `sessions` are saved list_sessions pages. Pure. */
export function cycleSteps(sessions = []) {
  const s = sessions.flatMap((f) => ["--sessions", f]);
  return [
    { name: "tip", cmd: "gh", args: ["api", `repos/brycejmurrin/f1-game/commits/${DEPLOY}/check-runs?per_page=100`, "--jq", TIP_JQ] },
    { name: "bus", cmd: "node", args: ["tools/ci/orch-restore.mjs", "--bus-only"] },
    { name: "prboard", cmd: "node", args: ["tools/ci/pr-board.mjs", "--brief", ...s] },
    { name: "stall", cmd: "node", args: ["tools/ci/land-stall.mjs"] },
    { name: "carry", cmd: "node", args: ["tools/ci/config-carry.mjs"] },
    { name: "sync", cmd: "node", args: ["tools/ci/needs-sync.mjs", "--all-land"] },
    { name: "deploy", cmd: "node", args: ["tools/ci/deploy.mjs", "--train"] },
    { name: "status", cmd: "node", args: ["tools/ci/status-board.mjs"] },
  ];
}

/** Lines a routine acts on (the verbs routines.md names), plus `= ` tallies. Pure. */
const ACT = /\b(RED|LAND-STALL|TRAIN-IDLE|LAND-QUEUE|STALE-GATE|CONFIG-VOID|NEEDS-ORCH|OWNER-GONE|OWNER-UNKNOWN|UNOWNED-DEAD|RETRIGGER|REFUSED|ARM-RACE|FOREIGN-LAPSED|tip-crossed|conflict|carry (routine|protected)|re-read|admit \d+|failure|in_progress|pending)\b/;
export function actLines(name, text, max = 20) {
  const lines = String(text).split("\n").filter((l) => l.trim());
  // The tip step prints only non-green checks: every line counts.
  const keep = name === "tip" ? lines : lines.filter((l) => l.startsWith("= ") || ACT.test(l));
  return keep.length > max ? [...keep.slice(0, max), `… ${keep.length - max} more in the log`] : keep;
}

/** One step's summary block. Pure. */
export function summarize({ name, code, secs, timedOut, text, log }) {
  const head = `### ${name} exit=${timedOut ? "TIMEOUT" : code} ${secs}s → ${log}`;
  const body = actLines(name, text);
  return [head, ...(body.length ? body : name === "tip" ? ["(tip green)"] : [])].join("\n");
}

function run(step, dir, timeoutS) {
  return new Promise((resolve) => {
    const log = path.join(dir, `${step.name}.log`);
    const out = fs.openSync(log, "w");
    const t0 = Date.now();
    const child = spawn(step.cmd, step.args, { stdio: ["ignore", out, out] });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); }, timeoutS * 1000);
    const done = (code) => {
      clearTimeout(timer);
      fs.closeSync(out);
      resolve({ name: step.name, code, timedOut, secs: Math.round((Date.now() - t0) / 1000), log, text: fs.readFileSync(log, "utf8") });
    };
    child.on("error", (e) => { fs.writeSync(out, `orch-cycle: ${e.message}\n`); done(127); });
    child.on("close", (code) => done(code ?? 1));
  });
}

export async function main(argv) {
  const sessions = [];
  let only = null, dir = DEFAULT_DIR, timeoutS = DEFAULT_TIMEOUT_S;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--sessions") sessions.push(argv[++i]);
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
  fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  const results = await Promise.all(steps.map((s) => run(s, dir, timeoutS)));
  for (const r of results) console.log(summarize(r));
  const bad = results.filter((r) => r.timedOut || r.code > 1);
  console.log(`= orch-cycle ${results.length} step(s) in ${Math.round((Date.now() - t0) / 1000)}s; ${bad.length ? `failed: ${bad.map((r) => r.name).join(",")}` : "all ran"}`);
  return bad.length ? 3 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
