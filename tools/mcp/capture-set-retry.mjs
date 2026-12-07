// @doc Plan a new capture set from a trusted terminal report and reconciled job state.
import { isDeepStrictEqual } from "node:util";
import { captureSetRecipe, captureSetRecipeArgs, planCaptureSet } from "./capture-set-plan.mjs";

const RETRYABLE_FAILURES = new Set(["cell_timeout", "cell_process_failed", "cell_evidence_unverified", "cell_worker_exited"]);
const TERMINAL_CELL_STATES = new Set(["verified", "failed", "skipped"]);

function isRetryable({ status, error }) {
  return status === "failed" && RETRYABLE_FAILURES.has(error) || status === "skipped" && error === "set_timeout";
}

/** Accepts the saved report or terminal stdout plus the original typed job args.
 * A legacy stdout-only report has no `cleanupComplete`: it is retried only when the job state itself
 * confirms cleanup (`cleanupComplete: true`); otherwise it reads `cleanup-unconfirmed`. */
export function planCaptureSetRetry(report, { jobState, cleanupPending, cleanupComplete, originalArgs } = {}) {
  if (jobState === "starting" || jobState === "running") {
    return { retry: null, preserved: [], reason: "job-active" };
  }
  if (!["verified", "partial", "failed"].includes(report?.state) || !Array.isArray(report.cells) ||
      !report.cells.every(cell => typeof cell?.id === "string" && TERMINAL_CELL_STATES.has(cell.status))) {
    return { retry: null, preserved: [], reason: "report-not-terminal" };
  }
  const byId = new Map(report.cells.map(cell => [cell.id, cell]));
  if (byId.size !== report.cells.length) return { retry: null, preserved: [], reason: "report-inconsistent" };
  const preserved = report.cells.filter(cell => cell.status === "verified").map(({ id, evidence }) => (
    typeof evidence?.path === "string" || typeof evidence?.uri === "string"
      ? { id, evidence: structuredClone(evidence) } : { id }
  ));
  const unavailable = reason => ({ retry: null, preserved, reason });
  const reportVerified = report.state === "verified" || report.ok === true;
  if (jobState === "done" || reportVerified) return unavailable("already-verified");
  if (jobState !== "failed" && jobState !== "cancelled") return unavailable("job-not-terminal");
  if (cleanupPending === true) return unavailable("cleanup-pending");
  if (cleanupComplete === false || report.cleanupComplete === false || report.cells.some(
    cell => cell.cleanupComplete === false || cell.error === "cleanup_incomplete"
  )) return unavailable("cleanup-incomplete");
  if ((jobState === "cancelled" && (cleanupPending !== false || cleanupComplete !== true)) ||
      (cleanupComplete !== true && (report.cleanupComplete !== true || report.cells.some(
        cell => cell.error === "cell_timeout" && cell.cleanupComplete !== true
      )))) return unavailable("cleanup-unconfirmed");
  if ((report.requested !== undefined && report.requested !== byId.size) ||
      (report.verified !== undefined && report.verified !== preserved.length)) {
    return unavailable("report-inconsistent");
  }
  if (!report.cells.some(isRetryable)) return unavailable("no-retryable-cells");

  // A plan in the sidecar contains the effective global settings. Older
  // stdout reports must use the trusted job arguments to recover those.
  const savedPlan = report.plan;
  if (savedPlan && ["viewport", "backend", "gpu", "timeoutS"].some(key => savedPlan[key] === undefined)) {
    return unavailable("recipe-unavailable");
  }
  let plan;
  try { plan = planCaptureSet(captureSetRecipeArgs(savedPlan ?? originalArgs)); }
  catch { return unavailable("recipe-unavailable"); }
  if (report.recipe !== undefined && !isDeepStrictEqual(report.recipe, captureSetRecipe(plan))) {
    return unavailable("report-inconsistent");
  }
  if (plan.cells.length !== byId.size || plan.cells.some(cell => {
    const row = byId.get(cell.id);
    return !row || Object.entries(cell).some(([key, value]) => row[key] !== undefined && row[key] !== value);
  })) return unavailable("report-inconsistent");

  const args = captureSetRecipeArgs({ ...plan, cells: plan.cells.filter(cell => isRetryable(byId.get(cell.id))) });
  return { retry: { tool: "apex_capture_set", args }, preserved };
}
