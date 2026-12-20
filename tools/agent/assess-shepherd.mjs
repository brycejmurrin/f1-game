#!/usr/bin/env node
// @doc Assess an enriched pr-board snapshot on stdin for the read-only Codex backup pilot.
// @skill fleet
import { readFileSync } from "node:fs";
import { isMain } from "../lib/is-main.mjs";
import { DRAFT_CHECK } from "../ci/lib/land-ci-evidence.mjs";
import { ciVerdict, isProtectedConfigPath, openVerdict, TRUSTED_ROWS } from "../ci/merge-gate.mjs";
import { PARK_LABELS } from "../ci/lib/lease.mjs";

const pathOK = p => typeof p === "string" && !p.includes("\\") &&
  p.split("/").every(part => part && part !== "." && part !== "..");

// Only a missing ready-tier check can be explained by a verified draft run.
function draftProof(row, check) {
  const missing = ciVerdict([], undefined, undefined, new Set());
  if (check?.pending !== true || check.ok !== false || check.evidence !== missing.evidence) return false;
  const proof = row.evidence.draftRun;
  const run = proof?.run;
  const draft = proof?.check;
  return Number.isSafeInteger(row.ciRunId) && run?.id === row.ciRunId && run.run_attempt === 1 &&
    run.event === "pull_request" && run.head_sha === row.sha && run.status === "completed" &&
    run.conclusion === "success" && Number.isSafeInteger(run.check_suite_id) &&
    draft?.head_sha === row.sha && Number.isSafeInteger(draft.id) &&
    draft.details_url === `https://github.com/brycejmurrin/f1-game/actions/runs/${run.id}/job/${draft.id}` &&
    ciVerdict([draft], DRAFT_CHECK, undefined, new Set([run.check_suite_id])).ok;
}

// Evidence is collected by the parent, never parsed from PR prose. This tool has no write mode.
function assess(r) {
  const e = r.evidence ?? {};
  const result = (verdict, reason) => ({ number: r.number, sha: r.sha, verdict, reason });
  const unknown = reason => result("UNKNOWN", reason);
  const skip = reason => result("NO-SHIP", reason);
  if (r.hold || r.mergeHold || r.land || r.trainCar != null || /^train\//.test(r.branch) ||
      (Array.isArray(e.labels) && e.labels.some(l => ["hold", "land", "train", ...PARK_LABELS].includes(l)))) return skip("excluded");
  if (r.ownershipReadError || r.lease === "unknown" || r.adoptedUnleased !== null ||
      !/^[a-f0-9]{40}$/.test(r.sha) || e.head !== r.sha || e.open !== true || e.draft !== r.draft ||
      !r.branch || r.trainCar !== null || r.hold !== false || r.mergeHold !== false ||
      r.land !== false || !Array.isArray(e.labels) || !e.labels.every(l => typeof l === "string"))
    return unknown("incomplete or changed PR");
  if (r.draft === false) return result("RECOVERY", "ready without land; check with owner");
  if (e.owner === "live" || r.lease === "live") return skip("live owner");
  if (r.draft !== true || !Number.isFinite(Date.parse(r.ciAt)) || e.ciSha !== r.sha)
    return unknown("draft or CI evidence");
  if (r.ci !== "success" || r.mergeableState === "dirty" || e.conflict === true) return skip("CI or conflict");
  if (!["released", "confirmed-gone"].includes(e.owner) || !["none", "lapsed", "released"].includes(r.lease))
    return unknown("ownership");
  if (e.diffSha !== r.sha || e.complete !== true || !Array.isArray(e.paths) ||
      !e.paths.length || !e.paths.every(pathOK)) return unknown("incomplete diff");
  if (e.paths.some(isProtectedConfigPath)) return skip("protected path");
  if (r.plan?.state !== "done" || r.ready !== "passed") return unknown("board plan or gate unresolved");
  if (e.reviewSha !== r.sha || e.gateSha !== r.sha) return unknown("review or gate SHA");
  if (e.blockers > 0 || e.plan === false || e.ready === false) return skip("blocker");
  // A trusted draft check fails its open row by design. Require that precise refusal,
  // plus affirmative evidence for every other trusted row, never a global green flag.
  const gate = e.merge;
  const expected = openVerdict({ state: "open", draft: true, number: r.number });
  if (gate?.trusted !== true || gate.pr !== r.number || gate.head !== r.sha || gate.train !== false ||
      gate.rows?.open?.ok !== false || gate.rows.open.evidence !== expected.evidence)
    return unknown("trusted draft gate");
  for (const key of TRUSTED_ROWS) {
    if (key === "open") continue;
    const check = gate.rows[key];
    if (key === "ci" && draftProof(r, check)) continue;
    if (check?.pending || typeof check?.ok !== "boolean") return unknown("pending or missing " + key);
    if (!check.ok) return skip("failed " + key);
  }
  if (e.conflict !== false || e.blockers !== 0 || e.plan !== true || e.ready !== true ||
      e.watcher !== true) return unknown("plan, review, gates or watcher");
  return result("SHIP", "advisory only; designated executor must recheck");
}

export function assessBoard({ rows }) {
  if (!Array.isArray(rows)) throw new TypeError("expected pr-board rows");
  // pr-board still emits JSON on exit 4. A single failed read invalidates the entire pass.
  const failed = rows.find(row => row.readError);
  const seen = new Set();
  const report = { advisory: true, candidates: [], recovery: [], deferred: [], remaining: 0 };
  for (const row of [...rows].sort((a, b) => (Date.parse(a.ciAt) || 0) - (Date.parse(b.ciAt) || 0) || a.number - b.number)) {
    if (!Number.isSafeInteger(row.number) || row.number < 1 || seen.has(row.number))
      throw new Error("invalid or duplicate PR number");
    seen.add(row.number);
    if (failed) {
      report.deferred.push({ number: row.number, sha: row.sha, verdict: "UNKNOWN",
        reason: `partial board (read failed for #${failed.number})` });
      continue;
    }
    const item = assess(row);
    if (item.verdict === "RECOVERY") report.recovery.push(item);
    else if (item.verdict !== "SHIP") report.deferred.push(item);
    else if (report.candidates.length < 4) report.candidates.push(item);
    else report.remaining++;
  }
  return report;
}

if (isMain(import.meta.url)) {
  const usage = "usage: node tools/agent/assess-shepherd.mjs < snapshot.json";
  if (process.argv[2] === "--help") { console.log(usage); process.exit(0); }
  if (process.argv.length !== 2) throw new Error(usage);
  console.log(JSON.stringify(assessBoard(JSON.parse(readFileSync(0, "utf8")))));
}
