#!/usr/bin/env node
/**
 * @doc Detach/status/wait/stop twin of `test-bg.mjs` for `cdmcp-measure.py`: `cdmcp-bg.mjs boot --port 3462`.
 * @skill mcp-probe
 * cdmcp-bg.mjs — start chrome-devtools MCP measurements in the BACKGROUND.
 *
 * Twin of tools/ci/test-bg.mjs for Chromium MCP probes. Detaches
 * tools/mcp/cdmcp-measure.py, leaves a log to tail, and exposes --status/--wait/
 * --stop. Anchor watchers on the terminal line:
 *
 *   = run passed|failed|timedout|interrupted
 *
 * Never on heartbeat-like text (there is none — but do not match "failed" inside
 * gate lines alone). Never run while a Playwright group is in flight.
 *
 *   APEX_PORT=3462 node tools/mcp/cdmcp-bg.mjs ui
 *   node tools/mcp/cdmcp-bg.mjs ui --port 3462
 *   node tools/mcp/cdmcp-bg.mjs full --url http://127.0.0.1:3462/?v=1138
 *
 * Port defaults: --port > APEX_PORT/PORT env > 3456. Each worktree keeps its
 * own artifacts/logs/; only the HTTP port must differ across concurrent trees.
 *
 *   node tools/mcp/cdmcp-bg.mjs --status
 *   node tools/mcp/cdmcp-bg.mjs --wait
 *   node tools/mcp/cdmcp-bg.mjs --stop
 *   (a start over a live run exits 2; add --force to SIGTERM it and start anew)
 *
 * Every signal and wait is gated on ownership (#11490 m2): the state records the measure's command-line marker
 * and process birth, and a PID whose identity no longer matches (reused after a reboot or exit) is never
 * signalled, waited on or reported "running". APEX_CDMCP_BG_DIR moves the state and log (unit tests only).
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "../lib/is-main.mjs";
import { compareJobBirth, processBirth } from "../lib/process-tree.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOGDIR = process.env.APEX_CDMCP_BG_DIR ? path.resolve(process.env.APEX_CDMCP_BG_DIR) : path.join(ROOT, "artifacts/logs");
const LOG = path.join(LOGDIR, "cdmcp-measure.log");
const JSON_OUT = path.join(LOGDIR, "cdmcp-measure.json");
const STATE = path.join(LOGDIR, "cdmcp-bg.json");
const MEASURE = path.join(ROOT, "tools/mcp/cdmcp-measure.py");

/** The marker a measure's command line carries; recorded in the state beside its birth. */
export const MARKER = MEASURE;
const WAIT_MAX_MS = 2 * 60 * 60 * 1000;   // --wait gives up after 2 h (a measure is minutes)

/** The command line of `pid` (procfs, else ps), or null when it cannot be read. */
export function cmdlineOf(pid) {
  try { return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " "); } catch { /* no procfs */ }
  try { return execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8", timeout: 5000 }).trim() || null; }
  catch { return null; }
}

/** The recorded run is ours only while its PID's command line carries the recorded marker AND its process birth
 *  is the recorded one. A state with neither (written before #11490) proves nothing, so it is never ours. */
export function owned(st, { read = cmdlineOf, birthOf = processBirth } = {}) {
  const pid = st && st.pid;
  if (!Number.isSafeInteger(pid) || pid <= 0 || typeof st.marker !== "string" || !st.marker) return false;
  return (read(pid) || "").includes(st.marker) && compareJobBirth(st.birth, birthOf(pid)) === "same";
}
const alive = (st) => owned(st);

const readState = () => {
  try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { return null; }
};

function outcome() {
  let text = "";
  try { text = fs.readFileSync(LOG, "utf8"); } catch { /* */ }
  const m = [...text.matchAll(/= run (passed|failed|timedout|interrupted)\b[^\n]*/g)].pop();
  if (m) return m[0].replace(/^= run /, "");
  const st = readState();
  if (st?.pid && alive(st)) return "running";
  return st?.pid ? "died before finishing" : "idle";
}

function status() {
  const st = readState();
  const o = outcome();
  if (!st) {
    console.log("cdmcp-measure   (no run recorded)");
    return;
  }
  console.log(`cdmcp-measure   pid=${st.pid}  ${o.padEnd(28)}  ${st.log || "artifacts/logs/cdmcp-measure.log"}`);
  if (fs.existsSync(JSON_OUT)) console.log(`json:           ${path.relative(ROOT, JSON_OUT)}`);
}

async function wait() {
  const st = readState();
  if (!st?.pid) {
    console.log("nothing to wait for");
    return;
  }
  process.stdout.write(`waiting on pid=${st.pid} …`);
  const t0 = Date.now();
  while (alive(st)) {
    if (Date.now() - t0 > WAIT_MAX_MS) {
      process.stdout.write("\n");
      console.error(`gave up after ${WAIT_MAX_MS / 60000} min; the run is still going (--status, --stop)`);
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 2000));
    process.stdout.write(".");
  }
  process.stdout.write("\n");
  status();
  // Exit non-zero if last run failed
  const o = outcome();
  if (/^failed|^timedout|^interrupted|died/.test(o)) process.exit(1);
}

/** Signal the recorded run's group (else the PID), only while it is ours. */
function signal(st, sig) {
  if (!alive(st)) return false;
  try { process.kill(-st.pid, sig); } catch {
    try { process.kill(st.pid, sig); } catch { /* gone */ }
  }
  return true;
}

function stop() {
  const st = readState();
  if (!st?.pid || !alive(st)) {
    console.log(st?.pid ? `nothing running (pid=${st.pid} is not ours: gone, or its identity does not match; left alone)` : "nothing running");
    return;
  }
  signal(st, "SIGTERM");
  console.log(`sent SIGTERM to pid=${st.pid}`);
}

/** SIGTERM, then SIGKILL after 10 s; true once the old run is gone (bounded at 15 s). */
async function stopAndWait(st) {
  signal(st, "SIGTERM");
  const t0 = Date.now();
  while (alive(st) && Date.now() - t0 < 15000) {
    if (Date.now() - t0 > 10000) signal(st, "SIGKILL");
    await new Promise((r) => setTimeout(r, 250));
  }
  return !alive(st);
}

async function start(argv) {
  fs.mkdirSync(LOGDIR, { recursive: true });
  const prior = readState();
  if (prior?.pid && alive(prior)) {
    console.error(`cdmcp-measure already running (pid=${prior.pid}). --stop first, or --force.`);
    if (!argv.includes("--force")) process.exit(2);
    // the old run must be gone before its log is truncated under it
    if (!(await stopAndWait(prior))) { console.error(`pid=${prior.pid} did not exit; not starting`); process.exit(2); }
  }

  const args = argv.filter((a) => a !== "--force");
  // Default profile
  if (!args.length || args[0].startsWith("--")) args.unshift("boot");

  const fd = fs.openSync(LOG, "w");
  const child = spawn("python3", [MEASURE, ...args], {
    cwd: ROOT,
    detached: true,
    stdio: ["ignore", fd, fd],
  });
  child.unref();
  fs.closeSync(fd);

  const state = {
    pid: child.pid,
    marker: MARKER,
    birth: processBirth(child.pid),
    log: path.relative(ROOT, LOG),
    json: path.relative(ROOT, JSON_OUT),
    started: new Date().toISOString(),
    args,
  };
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
  console.log(`> cdmcp-measure   pid=${child.pid}  log=${state.log}`);
  console.log(`\ntail:    tail -f ${state.log}`);
  console.log(`json:    cat ${state.json}`);
  console.log("check:   node tools/mcp/cdmcp-bg.mjs --status");
  console.log("block:   node tools/mcp/cdmcp-bg.mjs --wait");
  console.log(
    `watch:   until grep -qE '= run (passed|failed|timedout|interrupted)' ${state.log}; ` +
      `do sleep 15; done; grep -E '= run ' ${state.log} | tail -1`
  );
}

const USAGE =
  "usage: node tools/mcp/cdmcp-bg.mjs <boot|ui|full> [--port N] [--url URL] [--force]\n" +
  "       node tools/mcp/cdmcp-bg.mjs --status | --wait | --stop\n" +
  "       node tools/mcp/cdmcp-bg.mjs --help";

const argv = isMain(import.meta.url) ? process.argv.slice(2) : null;
if (!argv) { /* imported: exports only */ }
else if (argv.includes("--status")) status();
else if (argv.includes("--wait")) await wait();
else if (argv.includes("--stop")) stop();
else if (!argv.length || argv.includes("--help") || argv.includes("-h")) {
  // --help must NOT fall into start(): start() rewrites a leading `--…` as
  // `boot --…`, so `cdmcp-bg.mjs --help` used to detach a full Chromium measure.
  const out = !argv.length ? console.error : console.log;
  out(USAGE);
  process.exit(!argv.length ? 2 : 0);
} else await start(argv);
