#!/usr/bin/env node
// orch-cycle.mjs — the orchestrator's cycle reads, all at once, as ONE background job.
// @doc Cycle reads in parallel: one log per step, one filtered summary when all are done.
// @skill dispatcher
//
//   node tools/ci/orch-cycle.mjs [--sessions <list_sessions page>[,<page>…] [<page>…]]… [--only a,b] [--timeout <s>] [--dir <d>]
//   (every page of list_sessions {mine:true}: repeat the flag, list pages after it, or comma-join them; each one
//   reaches every step that reads sessions, #12827 T3)
//   node tools/ci/orch-cycle.mjs --list
//   node tools/ci/orch-cycle.mjs --host codex [--only a,b] [--timeout <s>] [--dir <d>]   (D-083, #12917)
//   node tools/ci/orch-cycle.mjs --train [--timeout <s>] [--dir <d>]   (Bryce's /train, #13328)
//
// --train: only the tip, train, stall and status steps (status with `--since <dir>/train-since.json`, so a repeat ask
// reads "unchanged since HH:MM"), then `### train card`: at most 6 lines, the first a URL (trainCard). Still read-only;
// any act on a stall line is the routines' (skill dispatcher references/commands.md §/train).
//
// --host codex: one checkpoint of a Codex orchestrator, still ONE background job (Bryce types `tick` in the Codex
// thread to run one). A Codex thread has no routines, create_session, send_message or send_later: GitHub is the whole
// bus. The steps are the board, the land gates, ready-sweep, the #8679 requests addressed to codex, and the #7148
// Needs list (codexSteps); after the summaries it prints `### codex checkpoint`, the actions for that checkpoint
// (codexActions): ACK on the bus, steer on GitHub, launch through `node tools/ci/codex-launch.mjs`, one Needs list.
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
import { api } from "./github-api.mjs";
import { readPages } from "./pr-review-read.mjs";

export const DEFAULT_DIR = "artifacts/logs/orch-cycle";
export const DEFAULT_TIMEOUT_S = 900;
/** Seconds between the timeout's SIGTERM and the SIGKILL that follows if the step is still alive. */
export const KILL_GRACE_S = 10;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const HOSTS = Object.freeze(["claude", "codex"]);
/** The Codex launch tool (D-083 (1)): one Codex Cloud task per claimed issue. */
export const CODEX_LAUNCH = "node tools/ci/codex-launch.mjs";
const USAGE = "usage: node tools/ci/orch-cycle.mjs [--host claude|codex] [--train] [--sessions <page>…] [--only a,b] [--timeout <s>] [--dir <d>] | --list [--host codex] | --help\n" +
  "  runs the orchestrator cycle reads in parallel (run it with Bash run_in_background); one log per step under --dir,\n" +
  "  then one summary block per step with only the lines a routine acts on. Exit 0 ran, 2 usage, 3 a step failed.";
const DEPLOY = DEPLOY_BRANCH;
/** Deploy-tip check-runs: page with per_page=100 until short or total_count (#13085 m1: one page hid failures past 100). */
export const TIP_CHECK_MAX_PAGES = 50;

/** A check-run line the tip step acts on (same filter as the old --jq). Pure. */
export function tipRunActs(r) {
  const c = r?.conclusion;
  return c !== "success" && c !== "skipped" && c !== "neutral";
}

/** Page every check-run on the deploy ref; `request` matches pr-review-read (tests inject a stub). Pure aside from I/O. */
export function readDeployTipCheckRuns(request, { ref = DEPLOY, maxPages = TIP_CHECK_MAX_PAGES } = {}) {
  const path = `commits/${encodeURIComponent(ref)}/check-runs`;
  const { items, total, error } = readPages(request, path, { pick: (j) => j?.check_runs, total: (j) => j?.total_count, max: maxPages });
  const read = items.length;
  const truncated = Boolean(error) || (total !== undefined && read < total);
  const act = items.filter(tipRunActs).map((r) => `${r.name} ${r.status} ${r.conclusion ?? "null"}`);
  if (truncated) {
    act.push(error ? `= tip unknown: ${error}` : `= tip unknown: read ${read} of ${total} check run(s); more remain`);
  }
  return { act, truncated, error };
}

/** Print deploy-tip check lines to stdout; exit 1 when anything acts or the list was truncated. Injectable for tests. */
export function tipReadMain({ request = api, log = console.log } = {}) {
  const { act, truncated } = readDeployTipCheckRuns(request);
  for (const line of act) log(line);
  const hasBad = act.some((l) => !l.startsWith("= "));
  return hasBad || truncated ? 1 : 0;
}

/** The steps, in routines.md order. `sessions` are saved list_sessions pages; every pr-board read gets all of them
 *  (prboard: OWNER-GONE and coverage; gates: ownerlessDraft). Pure. */
export function cycleSteps(sessions = []) {
  const s = sessions.flatMap((f) => ["--sessions", f]);
  return [
    { name: "tip", cmd: "node", args: ["tools/ci/orch-cycle.mjs", "--tip-read"] },
    { name: "bus", cmd: "node", args: ["tools/ci/orch-restore.mjs", "--bus-only"] },
    { name: "prboard", cmd: "node", args: ["tools/ci/pr-board.mjs", "--brief", ...s] },
    { name: "stall", cmd: "node", args: ["tools/ci/land-stall.mjs"] },
    // Each land PR's merge gate, from the `gate` commit status pr-board reads (one board read for every PR), never a
    // per-PR `merge-gate --pr` (60–163 s each; 3 reads lost to exit 143 in one cycle, retro #11889 R14).
    { name: "gates", cmd: "node", args: ["tools/ci/pr-board.mjs", "--json", ...s] },
    { name: "carry", cmd: "node", args: ["tools/ci/config-carry.mjs"] },
    { name: "sync", cmd: "node", args: ["tools/ci/needs-sync.mjs", "--all-land"] },
    { name: "deploy", cmd: "node", args: ["tools/ci/deploy.mjs", "--train"] },
    { name: "train", cmd: "node", args: ["tools/ci/train-status.mjs"] },
    { name: "status", cmd: "node", args: ["tools/ci/status-board.mjs"] },
  ];
}

/** A Codex orchestrator's checkpoint steps (D-083, #12917): no list_sessions pages exist on Codex, so no step reads
 *  sessions; the bus step reads the requests to `codex`, and `sweep` / `needs` add the launch and Bryce lists. Pure. */
export function codexSteps() {
  const byName = new Map(cycleSteps().map((s) => [s.name, s]));
  return [
    byName.get("tip"),
    { name: "bus", cmd: "node", args: ["tools/ci/orch-restore.mjs", "--bus-only", "--host", "codex"] },
    byName.get("prboard"),
    byName.get("gates"),
    byName.get("stall"),
    byName.get("sync"),
    { name: "sweep", cmd: "node", args: ["tools/ci/ready-sweep.mjs"] },
    { name: "needs", cmd: "node", args: ["tools/ci/orch-restore.mjs", "--needs-only"] },
  ];
}

/** Bryce's `/train` (#13328): the tip, the train, its stalls and the status card, nothing else. `dir` holds the
 *  --since snapshot. Pure. */
export function trainSteps(dir = DEFAULT_DIR) {
  const byName = new Map(cycleSteps().map((s) => [s.name, s]));
  return [byName.get("tip"), byName.get("train"), byName.get("stall"),
    { name: "status", cmd: "node", args: ["tools/ci/status-board.mjs", "--since", path.join(dir, "train-since.json")] }];
}

const REPO_URL = "https://github.com/brycejmurrin/f1-game";
/** The stall verbs /train surfaces, at most three lines. */
const STALL = /\b(TIP-RED|LAND-STALL|TRAIN-IDLE|STALE-GATE)\b/;
/** `### train card`: ≤ 6 lines, the first a URL (the train PR, else the deploy tip's checks): tip, train + CI, ≤ 3
 *  stall lines, then the status card's NEXT line or "unchanged since". `results`: run() results. Pure. */
export function trainCard(results) {
  const text = (n) => String(results.find((r) => r.name === n)?.text || "");
  const lines = (n) => text(n).split("\n").map((l) => l.trim()).filter(Boolean);
  const tip = lines("tip"), train = lines("train"), status = lines("status");
  const num = /^train #(\d+)/.exec(train.find((l) => /^train #\d+/.test(l)) || "")?.[1];
  const url = num ? `${REPO_URL}/pull/${num}` : `${REPO_URL}/commits/${DEPLOY}`;
  const tipLine = tip.length ? `tip RED: ${tip.slice(0, 2).join("; ")}${tip.length > 2 ? ` (+${tip.length - 2})` : ""}` : "tip green";
  const head = train.find((l) => /^(train #|no train)/.test(l)) || "train: unread";
  const ci = train.find((l) => /^CI on head:/.test(l));
  const stalls = lines("stall").filter((l) => STALL.test(l)).slice(0, 3);
  const next = status.find((l) => /^unchanged since /.test(l)) || status.find((l) => /^NEXT /.test(l)) || "status: unread";
  return [url, tipLine, `${head}${ci ? ` · ${ci.replace(/^CI on head: /, "ci ")}` : ""}`, ...stalls, next].slice(0, 6);
}

/** The steps for a host. Pure. */
export const stepsFor = (host, sessions = []) => (host === "codex" ? codexSteps() : cycleSteps(sessions));

/** The `### codex checkpoint` block: what a Codex orchestrator does with this checkpoint's results, GitHub only
 *  (other-hosts.md §Codex as orchestrator). `results` are run() results (name, text). Pure. */
export function codexActions(results) {
  const text = (n) => String(results.find((r) => r.name === n)?.text || "");
  const lines = (n, re) => text(n).split("\n").filter((l) => re.test(l));
  const bus = lines("bus", /^BUS-PENDING /), launch = lines("sweep", /\bLAUNCHABLE #\d+/), needs = lines("needs", /^NEEDS /);
  const hold = lines("sweep", /^= ready-sweep: hold\b/).length > 0;
  const prs = new Set(["prboard", "stall", "sync"].flatMap((n) => actLines(n, text(n), 1e9)).filter((l) => !l.startsWith("= ")));
  const gated = lines("gates", /^GATE #\d+ .*\|/);
  const out = ["### codex checkpoint (D-083: GitHub is the bus; no create_session, send_message or send_later)"];
  out.push(bus.length ? `1. ACK ${bus.length} bus request(s) on #8679: one \`\`\`bus block each (FROM: codex:<this thread>, KIND: ACK, an \`ACK-ID: <id>\` line), after acting on it`
    : "1. bus #8679: no request to codex awaits an ACK");
  out.push(prs.size || gated.length ? `2. ${prs.size + gated.length} PR line(s) above: a red on a live owner's head is the owner's; steer on GitHub (an \`orchestrator:\` PR comment or the Hand-off \`next:\`), adopt only by steward lease.md`
    : "2. PRs: nothing to act on");
  out.push(hold ? "3. launch nothing: ready-sweep reads a queue hold"
    : launch.length ? `3. ${launch.length} launchable issue(s): at most \`admit N\` (status-board), each claimed first (\`claims #<n> — codex:<task>\`), then \`${CODEX_LAUNCH}\` for it; record the task URL in the claim`
      : "3. launch: no launchable issue");
  out.push(needs.length ? `4. ${needs.length} Needs item(s): ONE list in Bryce's chat while he is chatting here (links + the exact \`decision:\` line), else \`needs-decision\` + one comment`
    : "4. Needs: none listed");
  out.push("5. next checkpoint: Bryce types `tick` (no timer on Codex)");
  return out;
}

/** Lines a routine acts on (the verbs routines.md names), plus `= ` tallies. Pure. */
const ACT = /\b(RED|LAND-STALL|TRAIN-IDLE|LAND-QUEUE|STALE-GATE|CONFIG-VOID|NEEDS-ORCH|OWNER-GONE|OWNER-UNKNOWN|UNOWNED-DEAD|RETRIGGER|REFUSED|ARM-RACE|FOREIGN-LAPSED|tip-crossed|conflict|carry (routine|protected)|re-read|admit \d+|failure|in_progress|pending|BUS-PENDING|LAUNCHABLE|NEEDS)\b/;
export function actLines(name, text, max = 20) {
  if (name === "gates") return gateLines(text, { max });
  if (name === "train") return String(text).split("\n").filter((l) => /^(train #|why:|cars \(|CI on head:|gate:|no train|= train)/.test(l));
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
  let only = null, dir = DEFAULT_DIR, timeoutS = DEFAULT_TIMEOUT_S, host = "claude", list = false, train = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--sessions" || a.startsWith("--sessions=")) { const { pages, next } = sessionPages(argv, i); sessions.push(...pages); i = next; }
    else if (a === "--only") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) { console.error("orch-cycle: --only requires a comma-separated step list\n" + USAGE); return 2; }
      only = new Set(String(v).split(",").map((s) => s.trim()).filter(Boolean));
    }
    else if (a === "--dir") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) { console.error("orch-cycle: --dir requires a value\n" + USAGE); return 2; }
      dir = v;
    }
    else if (a === "--timeout") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) { console.error("orch-cycle: --timeout requires a value\n" + USAGE); return 2; }
      timeoutS = Number(v);
    }
    else if (a === "--host" || a.startsWith("--host=")) { host = a.includes("=") ? a.slice(7) : argv[++i]; if (!HOSTS.includes(host)) { console.error(USAGE); return 2; } }
    else if (a === "--list") list = true;
    else if (a === "--train") train = true;
    else if (a === "--help" || a === "-h") { console.log(USAGE); return 0; }
    else { console.error(USAGE); return 2; }
  }
  if (list) { console.log(stepsFor(host).map((s) => `${s.name}: ${s.cmd} ${s.args.join(" ")}`).join("\n")); return 0; }
  if (!(timeoutS > 0) || sessions.some((f) => !f)) { console.error("orch-cycle: bad --timeout or --sessions"); return 2; }
  if (host === "codex" && sessions.length) { console.error("orch-cycle: --host codex reads no list_sessions pages (a Codex thread has none)"); return 2; }
  if (train && (host !== "claude" || sessions.length || only)) { console.error("orch-cycle: --train takes no --host codex, --sessions or --only"); return 2; }
  const allSteps = train ? trainSteps(dir) : stepsFor(host, sessions);
  if (only) {
    const valid = new Set(allSteps.map((s) => s.name));
    const unknown = [...only].filter((n) => !valid.has(n));
    if (unknown.length) { console.error(`orch-cycle: unknown step name(s) in --only: ${unknown.join(",")}\n${USAGE}`); return 2; }
  }
  const steps = allSteps.filter((s) => !only || only.has(s.name));
  if (!steps.length) { console.error(`orch-cycle: no step matches --only (steps: ${stepsFor(host).map((s) => s.name).join(",")})`); return 2; }
  dir = path.resolve(ROOT, dir);
  fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  const results = await Promise.all(steps.map((s) => run(s, dir, timeoutS)));
  for (const r of results) console.log(summarize(r));
  if (host === "codex") console.log(codexActions(results).join("\n"));
  if (train) console.log(["### train card", ...trainCard(results)].join("\n"));
  const bad = results.filter(failed);
  console.log(`= orch-cycle ${results.length} step(s) in ${Math.round((Date.now() - t0) / 1000)}s; ${bad.length ? `failed: ${bad.map((r) => r.name).join(",")}` : "all ran"}`);
  return bad.length ? 3 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  process.exitCode = argv[0] === "--tip-read" ? tipReadMain() : await main(argv);
}
