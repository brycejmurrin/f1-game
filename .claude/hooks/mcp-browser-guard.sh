#!/bin/bash
# PreToolUse guard for the MCP tools that launch or drive a browser (the settings.json matcher selects the
# candidates; .claude/hooks/mcp_browser_rules.py judges each call on its name AND tool_input, so a tree-mode call
# such as apex_eval {vm:true}, apex_agent {vm:true}, debugger_node_test, output_read or a tree-kind apex_job_start passes):
#   * a SUBAGENT (the payload's agent_id) never starts or drives one (AGENTS.md §Verification 10);
#   * the MAIN session does not open one while a `playwright test` / run-playwright.mjs process is live in THIS
#     checkout (one browser is the box's whole capacity). Scoped by the process cwd's git toplevel, so a nested
#     worktree under this checkout does not count;
#   * the MAIN session's browser-use call (browser_exec/screenshot) waits while the apex browser lock is held or a
#     browser job runs (debug-chrome.mjs `occupant`): with no attachable browser it launches its own Chromium.
# Exit 2 refuses; an unreadable payload is a refusal (fail closed). A seatbelt against accidents, not a boundary.
command -v python3 >/dev/null 2>&1 || { echo "BLOCKED: mcp-browser-guard needs python3 (fail closed)." >&2; exit 2; }
python3 /dev/fd/3 "$(cd "$(dirname "$0")/../.." && pwd)" 3<<'PY'
import json, os, sys
root = os.path.realpath(sys.argv[1])
sys.path.insert(0, os.path.join(root, ".claude", "hooks"))
from mcp_browser_rules import browser_occupant, is_browser_call, is_browser_use, live_playwright_pid
try:
    d = json.load(sys.stdin)
    if not isinstance(d, dict): raise ValueError
except Exception:
    sys.stderr.write("BLOCKED: mcp-browser-guard could not read the hook payload, so it cannot tell a subagent from the main session; a browser tool is refused rather than risk a second Chromium.\n"); sys.exit(2)
name = str(d.get("tool_name") or "")
ti = d.get("tool_input", {})
if isinstance(ti, str):
    try: ti = json.loads(ti)
    except ValueError: ti = None
if not is_browser_call(name, ti if isinstance(ti, dict) else None, root):
    sys.exit(0)
aid = d.get("agent_id")
if isinstance(aid, str) and aid.strip():
    if name.startswith("mcp__js-debugger__"):
        sys.stderr.write("BLOCKED: " + name + " acts on a debugger attach session (opening, probing or closing one, on a page or a Node --inspect target), and attach sessions are parent-only: a subagent never holds one (AGENTS.md §Verification 10). Use debugger_node_test, debugger_targets or the read-backs (debugger_state, debugger_wait, debugger_collect_status, output_read), and report what needs an attach as NOT RUN.\n"); sys.exit(2)
    sys.stderr.write("BLOCKED: " + name + " drives a browser, and a subagent never starts one (AGENTS.md §Verification 10). Use the node-only routes (apex_eval {vm:true}, apex_agent {vm:true}, debugger_node_test, a tree-kind apex_job_start) and report what needs a browser as NOT RUN.\n"); sys.exit(2)
pid = live_playwright_pid(root)
if pid:
    sys.stderr.write("BLOCKED: " + name + " would open a second browser while a Playwright run (pid " + pid + ") is live in this checkout. Wait for its '= run …' line or stop it (node tools/ci/test-bg.mjs --stop), then retry.\n"); sys.exit(2)
if is_browser_use(name):
    who = browser_occupant(root)
    if who:
        sys.stderr.write("BLOCKED: " + name + " would launch a second browser while " + who + ". Wait for apex_job_status / the apex_* tool to finish (one browser at a time), then retry; to drive the shared debug Chromium, start it with apex_debug_chrome and browser-use attaches to it.\n"); sys.exit(2)
PY
rc=$?
case "$rc" in 0|2) exit "$rc" ;; *) echo "BLOCKED: mcp-browser-guard failed with exit $rc, so this browser tool is refused (fail closed)." >&2; exit 2 ;; esac
