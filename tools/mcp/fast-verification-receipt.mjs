// @doc Distinguish a completed fast verification result from a producer refusal.
const PARTIAL_VERDICTS = new Set(["partial", "unmatched", "nothing-ran"]);
const SELECTIONS = new Set(["none", "matched", "partial", "unmatched"]);

/** A completed partial run may exit 2. Usage errors and refusals also exit 2. */
export function completedFastVerification(out, exit) {
  if (exit !== 0 && exit !== 2) return false;
  if (!out || out.error != null || !SELECTIONS.has(out.selection) ||
      !Number.isSafeInteger(out.files) || out.files < 0 ||
      !Array.isArray(out.phases) || !Array.isArray(out.batches) || !Array.isArray(out.notRun)) return false;
  return exit === 0 ? out.verdict === "pass" : PARTIAL_VERDICTS.has(out.verdict);
}

export function fastVerificationCallResult(body) {
  if (body.error != null || (body.exit !== 0 && body.exit !== 2)) return body;
  if (completedFastVerification(body.out, body.exit)) return { ...body, ok: true };
  return { ...body, ok: false, error: "verification_result_unverified",
    message: "Fast verification did not produce a complete verdict that matches its exit code." };
}
