// @ts-check
/**
 * @doc "Is this sha green?" in one place: first-attempt green over ci.yml and pages.yml runs, and a stdin CLI for shells.
 *
 * #8268 (from #7408 row 27): tools/ci carried three definitions of a green sha. Bryce's decision (2026-12-03, recorded
 * on #8268): "First-attempt green": green = the newest run on that sha passed on its first attempt; a pass that needed
 * a retry counts as red (AGENTS.md rule 9). So, per workflow:
 *   - a live run (queued / in progress, a re-run included) wins: the verdict is not in yet (`pending`);
 *   - otherwise the NEWEST run decides (highest id; a re-run keeps its id and bumps run_attempt). An older run, a
 *     cancelled one that a newer run replaced included, has no vote;
 *   - the newest run is green only when it concluded `success` on run_attempt 1. Success on attempt > 1 is red,
 *     and so is a newest run that was cancelled (nothing replaced it: a timeout until proven otherwise, rule 8),
 *     failed, or skipped.
 * A sha is green when EVERY gate workflow that ran on it is green: a red ci.yml is not cured by a green pages.yml.
 *
 * Callers: tools/ci/base-green.sh (CLI below), tools/ci/reuse-draft-fast.sh (CLI with --exclude/--event),
 * tools/ci/reuse-draft-selected.mjs (passedFirstAttempt), tools/ci/pr-board.mjs ciState (which also accepts a pass
 * whose earlier attempts ci-freeze only paused: land-ci-evidence.mjs retriedRun, #15704). merge-gate.mjs's ci row
 * (PROTECTED) and needs-sync.mjs, which mirrors that row, keep their own retry rule.
 *
 * CLI (stdin = the runs API JSON, `{workflow_runs:[…]}` or `[…]`; always exits 0 so a shell caller fails safe):
 *   node tools/ci/lib/green.mjs [--workflows ci.yml,pages.yml] [--event pull_request] [--exclude <run id>]
 *     prints `<green|red|pending> <run id> <why>` or `none`, `unknown` on bad input. The run id is the deciding run:
 *     the first red or pending workflow's, else the newest green one.
 */
import { isMain } from "../../lib/is-main.mjs";
import { exitIfHelp } from "../../lib/cli-args.mjs";

/** The workflows whose runs gate a sha. */
export const GATE_WORKFLOWS = Object.freeze(["ci.yml", "pages.yml"]);
/** Run statuses that mean "not finished yet". */
const LIVE = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);

/** The workflow file name of a run (`ci.yml` from `.github/workflows/ci.yml`), or "" when it has no path. */
export const workflowOf = (run) => String(run?.path || "").split("/").pop() || "";

/** The attempt a run's conclusion belongs to. The API always sends run_attempt; a row without the field (a board
 *  fixture) is attempt 1, and a present but unusable value (null, 0, a string) is 0: never first-attempt evidence. */
export const attemptOf = (run) => (run?.run_attempt === undefined ? 1
  : Number.isInteger(run.run_attempt) && run.run_attempt > 0 ? run.run_attempt : 0);

/** One finished run passed on its first attempt. Pure. */
export const passedFirstAttempt = (run) =>
  !!run && run.status === "completed" && run.conclusion === "success" && attemptOf(run) === 1;

/**
 * The verdict of ONE workflow's runs on one sha. Pure.
 * state is the deciding run's raw class (`success` also for a retried pass, so a caller that mirrors merge-gate's
 * own retry rule can still see it); verdict is the decision.
 * @param {Array<any>} runs runs of one workflow on one sha
 * @returns {{ verdict: "green"|"red"|"pending"|"none", state: "none"|"queued"|"in_progress"|"success"|"failure"|"cancelled", run: any, why: string }}
 */
export function workflowVerdict(runs) {
  const list = (runs || []).filter(Boolean);
  if (!list.length) return { verdict: "none", state: "none", run: null, why: "no run" };
  const byId = (a, b) => (Number(b.id) || 0) - (Number(a.id) || 0);
  const live = list.filter((r) => LIVE.has(r.status)).sort(byId);
  if (live.length) {
    const run = live.find((r) => r.status === "in_progress") || live[0];
    return { verdict: "pending", state: run.status === "in_progress" ? "in_progress" : "queued", run, why: `run ${run.id} is ${run.status}` };
  }
  const run = [...list].sort(byId)[0];
  const c = run.conclusion;
  if (c === "success") {
    const a = attemptOf(run);
    return a === 1
      ? { verdict: "green", state: "success", run, why: `run ${run.id} passed on its first attempt` }
      : { verdict: "red", state: "success", run, why: a ? `run ${run.id} passed on attempt ${a}, not its first` : `run ${run.id} passed on an unknown attempt (${JSON.stringify(run.run_attempt)})` };
  }
  const state = c === "cancelled" ? "cancelled" : ["failure", "timed_out", "startup_failure"].includes(c) ? "failure" : "none";
  return { verdict: "red", state, run, why: `run ${run.id} concluded ${c || "-"}` };
}

/**
 * Is this sha green? Pure. `runs` is every run on the sha (the API list for `head_sha`).
 * @param {Array<any>} runs
 * @param {{ workflows?: readonly string[], event?: string, exclude?: string|number|null }} [opts]
 *   workflows: the gate workflows (file names); event: keep only runs of this event; exclude: a run id to ignore
 *   (the caller's own run).
 * @returns {{ verdict: "green"|"red"|"pending"|"none", run: any, why: string, per: Record<string, ReturnType<typeof workflowVerdict>> }}
 */
export function shaGreen(runs, { workflows = GATE_WORKFLOWS, event = "", exclude = null } = {}) {
  /** @type {Record<string, Array<any>>} */
  const groups = {};
  for (const r of runs || []) {
    if (!r) continue;
    const wf = workflowOf(r);
    if (!workflows.includes(wf)) continue;
    if (event && r.event !== event) continue;
    if (exclude != null && String(r.id) === String(exclude)) continue;
    (groups[wf] ||= []).push(r);
  }
  /** @type {Record<string, ReturnType<typeof workflowVerdict>>} */
  const per = {};
  for (const wf of workflows) if (groups[wf]) per[wf] = workflowVerdict(groups[wf]);
  const all = Object.entries(per);
  if (!all.length) return { verdict: "none", run: null, why: `no ${workflows.join("/")} run`, per };
  for (const want of ["red", "pending"]) {
    const hit = all.find(([, v]) => v.verdict === want);
    if (hit) return { verdict: /** @type {"red"|"pending"} */ (want), run: hit[1].run, why: `${hit[0]} ${hit[1].why}`, per };
  }
  const newest = all.map(([, v]) => v.run).sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0))[0];
  return { verdict: "green", run: newest, why: all.map(([wf, v]) => `${wf} ${v.why}`).join("; "), per };
}

/** The CLI line for stdin `input`. Pure. */
export function cli(args, input) {
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? String(args[i + 1] || "") : ""; };
  let list;
  try {
    const j = JSON.parse(input);
    list = Array.isArray(j) ? j : j?.workflow_runs;
  } catch { return "unknown"; }
  if (!Array.isArray(list)) return "unknown";
  const wfs = opt("--workflows");
  const v = shaGreen(list, {
    workflows: wfs ? wfs.split(",").map((s) => s.trim()).filter(Boolean) : GATE_WORKFLOWS,
    event: opt("--event"),
    exclude: opt("--exclude") || null,
  });
  return v.verdict === "none" ? "none" : `${v.verdict} ${v.run?.id ?? "?"} ${v.why}`;
}

if (isMain(import.meta.url)) {
  exitIfHelp(process.argv.slice(2), "usage: node tools/ci/lib/green.mjs [--workflows ci.yml,pages.yml] [--event <e>] [--exclude <run id>]   (stdin runs JSON; prints green|red|pending <id> <why>, none or unknown; exit 0)");
  let input = "";
  process.stdin.setEncoding("utf8").on("data", (d) => { input += d; }).on("end", () => process.stdout.write(cli(process.argv.slice(2), input)));
}
