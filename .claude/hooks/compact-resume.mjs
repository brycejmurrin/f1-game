#!/usr/bin/env node
/**
 * compact-resume.mjs — SessionStart hook, matcher `compact` (.claude/settings.json).
 *
 * After an in-place compaction Claude Code adds this hook's stdout to the session's context (SessionStart
 * `source: "compact"`, code.claude.com/docs/en/hooks), so a compacted session resumes from GitHub state rather than
 * a lossy summary (research-agents rank 1, #1780 c7405520684; pilot: docs/notes/COMPACT-IN-PLACE-PILOT-2026-12-04.md).
 *
 *   orchestrator (APEX_ROLE=orchestrator) or PR sentinel (launch brief opens `TASK pr-sentinel`): runs `node tools/ci/orch-restore.mjs --no-board` and prints the newest ```orchestrator block
 *   summary from scratch/orch/state.json (session, rotation and hand-off links, routines, needs).
 *   any other session: the branch, its open PR, the Plan's `**now:**` line and the ```handoff block. A worker whose
 *   brief reads `STOP AT: compaction <N>` (D-#13441, #13441; tools/ci/brief.mjs COMPACT_STOP_MARK) has its compactions
 *   counted in scratch/compact-stop/<session> and gets the STOP line from the Nth on.
 *   a subagent (payload agent_id or a subagents/ transcript; it inherits APEX_ROLE): SUBAGENT_LINE only (#13314).
 *
 * Advisory: never blocks, a failure becomes one line, always exits 0.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { firstUserText, gitHead, isSubagent, openPr, readHead, roleOf, run, ghBin, sessionId } from "./session-ctx.mjs";

const TOOL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The whole message inside a subagent (session-ctx isSubagent): one line, no role, no rotation, no hand-off. */
export const SUBAGENT_LINE = "[compact-resume] subagent context was compacted; carry on with your brief (rotation and hand-off are the parent session's).";

/** The orchestrator lines from a state.json object (orch-restore's shape). Pure. */
export function orchLines(state, restoreLine) {
  const out = restoreLine ? [restoreLine] : [];
  if (!state) return [...out, "state: scratch/orch/state.json unreadable — run node tools/ci/orch-restore.mjs"];
  const routines = (state.routines || []).map((r) => `${r.id}${r.what && r.what !== "routine" ? ` (${r.what}${r.when ? ` ${r.when}` : ""})` : ""}`);
  const needs = state.needs || [];
  out.push(`orchestrator block: session ${state.orchestrator || "?"}`);
  if (state.rotation) out.push(`rotation comment: ${state.rotation}`);
  if (state.handoff) out.push(`hand-off comment: ${state.handoff}`);
  out.push(`routines: ${routines.length ? routines.join(", ") : "none named"}`);
  out.push(`needs Bryce: ${needs.length}${needs.slice(0, 5).map((n) => `\n  - ${n.what}${n.decision ? ` — ${n.decision}` : ""}`).join("")}`);
  return out;
}

/** The N of a brief's first `STOP AT: compaction <N>` (D-#13441, #13441), else null. Pure. */
export function compactStopOf(brief) {
  const m = /^STOP AT:\s*(?:compaction\s+(\d+)|(?:start\s*\+\s*)?\d+\s*k)/im.exec(String(brief || ""));
  return m && m[1] && Number(m[1]) > 0 ? Number(m[1]) : null;
}

/** Count one more compaction for `session` under `<proj>/scratch/compact-stop/`; returns the new count (1 on the first). */
export function bumpCompactions(proj, session) {
  const dir = path.join(proj, "scratch", "compact-stop");
  const file = path.join(dir, String(session || "unknown").replace(/[^\w.-]/g, "_"));
  let n = 0;
  try { n = Number.parseInt(fs.readFileSync(file, "utf8"), 10) || 0; } catch { /* first compaction */ }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `${n + 1}\n`);
  return n + 1;
}

/** The STOP line at or past the brief's compaction N (null before it). Pure. */
export function stopLine(count, of, pr = null) {
  if (!of || !count || count < of) return null;
  const n = pr?.number ? `#${pr.number}` : "<your PR>";
  return `STOP AT: compaction ${count} of ${of} (D-#13441): stop now, start no new unit. Push what is verified, refresh the PR body ` +
    `(node tools/ci/gh-body.mjs --pr ${pr?.number || "<n>"} --set "next: <step>"), add needs-owner to ${n} unless only ship is left, ` +
    "message the orchestrator (node tools/ci/brief.mjs send orchestrator \"CAP " + n + " compaction " + count + "\"), end the turn (skill steward §Lane 5).";
}

/** The whole message. Pure. */
export function render({ role, orch = null, branch = "", pr = null, note = "", stop = null }) {
  const head = `[compact-resume] context was compacted in place; resume from GitHub state, not the summary (role: ${role}).`;
  if (role !== "worker") {
    return [head, ...(orch || []),
      "next: re-read the rotation comment's ```orchestrator block and scratch/orch/ before acting; re-arm any Monitor you held.",
      note].filter(Boolean).join("\n");
  }
  // No PR means no GitHub state to resume from: the summary's Plan and ledger are the only record (#13794).
  const lines = [pr ? head : `[compact-resume] context was compacted in place (role: ${role}).`,
    `branch: ${branch || "? (detached or unreadable)"}`];
  if (!pr) lines.push("PR: none open for this branch; no PR: trust the summary's Plan and ledger");
  else {
    lines.push(`PR: #${pr.number} head ${String(pr.head || "").slice(0, 8)} — ${pr.title || ""}`);
    if (pr.now) lines.push(`plan: ${pr.now}`);
    lines.push(pr.fence ? "```handoff\n" + pr.fence + "\n```" : "Hand-off block: none in the PR body");
    lines.push(`next: node tools/ci/session-status.mjs --summary --pr ${pr.number}`);
  }
  if (note) lines.push(note);
  if (stop) lines.push(stop);
  return lines.join("\n");
}

function main(env = process.env) {
  let payload = {};
  try { payload = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch { /* no payload: still print */ }
  // A subagent inherits APEX_ROLE: one line, never orch-restore (it counts the orchestrator's compactions and prints
  // ROTATE) and never the hand-off orders, which belong to its parent session (#13314).
  if (isSubagent(payload)) return SUBAGENT_LINE;
  const proj = env.CLAUDE_PROJECT_DIR || process.cwd();
  const brief = firstUserText(readHead(payload.transcript_path || ""));
  const role = roleOf(env, brief);
  if (role !== "worker") {
    const dir = path.join(proj, "scratch", "orch");
    let restoreLine = "";
    if (ghBin(env)) {
      try {
        const out = run(process.execPath, [path.join(TOOL_ROOT, "tools/ci/orch-restore.mjs"), "--dir", dir, "--no-board"],
          { cwd: proj, timeout: 75000 });
        restoreLine = out.split("\n").filter((l) => l.startsWith("= ")).pop() || "";
      } catch (e) {
        restoreLine = `orch-restore failed (${String(e.stderr || e.message || e).split("\n").find(Boolean)?.slice(0, 200) || "error"}); the state below may be stale`;
      }
    } else restoreLine = "orch-restore skipped (no gh under the test runner)";
    let state = null;
    try { state = JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8")); } catch { /* orchLines says so */ }
    return render({ role, orch: orchLines(state, restoreLine) });
  }
  const { branch } = gitHead(proj);
  const pr = openPr(branch, { cwd: proj, env });
  const note = branch && !pr && !ghBin(env) ? "gh: skipped under the test runner" : "";
  const of = compactStopOf(brief);
  let stop = null;
  if (of) {
    const count = bumpCompactions(proj, sessionId(env, payload));
    stop = stopLine(count, of, pr) || `compaction ${count} of ${of}: carry on; push and refresh next: before the next one.`;
  }
  return render({ role, branch, pr, note, stop });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let out;
  try { out = main(); } catch (e) { out = `[compact-resume] failed: ${String(e?.message || e).slice(0, 200)}`; }
  process.stdout.write(out + "\n");
  process.exit(0);
}
