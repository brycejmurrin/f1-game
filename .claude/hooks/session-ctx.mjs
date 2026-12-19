// session-ctx.mjs — shared reads for the session-lifecycle hooks (compact-resume.mjs, session-report.mjs).
// Not a hook itself: no settings.json entry. Every read is best-effort and bounded; callers turn a failure into a line.
//
// gh: `APEX_GH_BIN` overrides the binary (tests point it at a stub). Under the node test runner (NODE_TEST_CONTEXT)
// with no override, network reads return null and writes are dry, so a unit test never reaches GitHub.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const REPO = "brycejmurrin/f1-game";
export const BOARD_ISSUE = 1780;
// The sentinel brief OPENS with `TASK pr-sentinel` (dispatcher orchestrator-brief); its `apex:task-pr-sentinel` tag is
// session metadata, never in the transcript. Anchored: a worker brief that only mentions the sentinel stays a worker.
const SENTINEL_RE = /^\s*TASK pr-sentinel\b/i;
const HEAD_BYTES = 256 * 1024;

/** The gh binary, or null when a test runs with no stub (no network from a unit test). */
export function ghBin(env = process.env) {
  if (env.APEX_GH_BIN) return env.APEX_GH_BIN;
  return env.NODE_TEST_CONTEXT ? null : "gh";
}

export const run = (cmd, args, { cwd, timeout = 20000, input } = {}) =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", timeout, input, stdio: [input == null ? "ignore" : "pipe", "pipe", "pipe"] });

/** `gh api <args>` parsed as JSON, or null on any failure. */
export function ghJson(args, { cwd, env = process.env, timeout = 20000 } = {}) {
  const gh = ghBin(env);
  if (!gh) return null;
  try { return JSON.parse(run(gh, ["api", ...args], { cwd, timeout })); } catch { return null; }
}

/** The transcript's first `bytes` as text ("" when unreadable). */
export function readHead(file, bytes = HEAD_BYTES) {
  try {
    const fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    fs.closeSync(fd);
    return buf.subarray(0, n).toString("utf8");
  } catch { return ""; }
}

/** The first typed user turn of a JSONL transcript head: the launch brief. Pure. */
export function firstUserText(head) {
  for (const line of String(head || "").split("\n")) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (row?.type !== "user" || row.isMeta || row.isSidechain) continue;
    const c = row.message?.content;
    const text = typeof c === "string" ? c
      : Array.isArray(c) ? c.map((p) => (typeof p === "string" ? p : p?.type === "text" ? p.text || "" : "")).join("\n") : "";
    if (text.trim()) return text;
  }
  return "";
}

/** The orchestrator, as the guards decide it: APEX_ROLE=orchestrator in the hook's own env (exact case), not a child
 *  session unless APEX_ORCH_ENV has the env_ shape, and neither key planted in a project, local or user settings
 *  `env` (#5819); an unreadable settings file is "no". A TWIN of `is_orchestrator` (github_rules.py) and
 *  session-start.sh `orch=`: change all three together. Reads settings files; `root` defaults like the Python twin. */
export function isOrchestrator(env, root = env?.CLAUDE_PROJECT_DIR || process.cwd()) {
  if (String(env?.APEX_ROLE || "") !== "orchestrator") return false;
  const files = [path.join(root, ".claude", "settings.json"), path.join(root, ".claude", "settings.local.json"),
    path.join(env?.HOME || os.homedir(), ".claude", "settings.json")];
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    try {
      const planted = JSON.parse(fs.readFileSync(f, "utf8"))?.env || {};
      if ("APEX_ROLE" in planted || "APEX_ORCH_ENV" in planted) return false;
    } catch { return false; }
  }
  return String(env?.CLAUDE_CODE_CHILD_SESSION || "") !== "1" || /^env_[A-Za-z0-9]{6,}$/.test(String(env?.APEX_ORCH_ENV || ""));
}

/** A hook payload fired inside a subagent (#13314): a non-blank `agent_id` (the field the guard hooks read), else a
 *  `transcript_path` under `<session>/subagents/` (Claude Code writes `subagents/agent-<id>.jsonl` there; seen
 *  2026-12-18, CLI 2.1.352). A subagent inherits APEX_ROLE, so the env alone cannot tell it from its parent. Pure. */
export function isSubagent(payload) {
  const aid = payload?.agent_id;
  if (typeof aid === "string" && aid.trim()) return true;
  return /[\\/]subagents[\\/]/.test(String(payload?.transcript_path || ""));
}

/** "orchestrator" | "sentinel" | "worker" from the env (isOrchestrator) and the launch brief. */
export function roleOf(env, brief) {
  if (isOrchestrator(env)) return "orchestrator";
  if (SENTINEL_RE.test(String(brief || ""))) return "sentinel";
  return "worker";
}

/** This cloud session's id as list_sessions prints it (`session_…`), else the CLI's own id, else "?". Pure. */
export function sessionId(env, payload) {
  const remote = String(env?.CLAUDE_CODE_REMOTE_SESSION_ID || "");
  if (/^cse_\w+$/.test(remote)) return remote.replace(/^cse_/, "session_");
  if (/^session_\w+$/.test(remote)) return remote;
  return String(payload?.session_id || env?.CLAUDE_CODE_SESSION_ID || "?");
}

/** The ```handoff fence's text and the Plan's `**now:**` line of a PR body. Pure. */
export function handoffOf(body) {
  const b = String(body || "").replace(/\r\n/g, "\n");
  const fence = /```handoff\n([\s\S]*?)```/.exec(b)?.[1]?.trimEnd() || "";
  const now = /^.*\*\*now:\*\*.*$/m.exec(b)?.[0]?.trim() || "";
  const owner = /^owner:[ \t]*(.+)$/m.exec(fence)?.[1]?.trim() || "";
  return { fence, now, owner };
}

/** The checkout's branch ("" when unreadable or detached) and short head. */
export function gitHead(cwd) {
  let branch = "", head7 = "";
  try { branch = run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd }).trim(); } catch { /* unreadable */ }
  try { head7 = run("git", ["rev-parse", "--short=7", "HEAD"], { cwd }).trim(); } catch { /* unreadable */ }
  return { branch: branch === "HEAD" ? "" : branch, head7 };
}

/** The open PR whose head is `branch`: { number, head, title, body, fence, now, owner } or null. */
export function openPr(branch, opts = {}) {
  if (!branch) return null;
  const list = ghJson([`repos/${REPO}/pulls?state=open&head=${REPO.split("/")[0]}:${branch}&per_page=1`], opts);
  const p = Array.isArray(list) ? list[0] : null;
  return p ? { number: p.number, head: p.head?.sha || "", title: p.title || "", body: p.body || "", ...handoffOf(p.body) } : null;
}
