#!/usr/bin/env bash
# MCP-call guard for Cursor → the repo's GitHub MCP guard
# (.claude/hooks/github-mcp-guard.sh, the one table behind all three doors): no
# merge, arm, API file write, run cancel or re-run; a PR close or a `hold` drop asks.
# Registered on preToolUse (matcher ^MCP:). beforeMCPExecution does not run on
# cloud agents, so that event is not wired. preToolUse sends
# {"tool_name": "MCP:<tool>", "tool_input": {...}, ...}; beforeMCPExecution's old
# shape {"tool_name", "tool_input": "<JSON string>", "mcp_server_name"} still
# works because github-mcp-guard.sh accepts both. The answer is
# {"permission": "allow"|"deny"|"ask", "user_message", "agent_message"}; exit 2
# also denies (https://cursor.com/docs/agent/hooks). edit-guard.sh still forwards
# `MCP:<tool>` here. preToolUse accepts "ask" but does not enforce it today.
# 2026-10-15: run
# cancels under the owner's account kept landing after both Claude doors refused
# them, and Cursor's MCP door was the one left open.
set -u
DIR=$(cd "$(dirname "$0")/../.." && pwd)
OUT=$(bash "$DIR/.claude/hooks/github-mcp-guard.sh"); RC=$?
python3 -c '
import json, sys
raw = sys.argv[1].strip()
try:
    if int(sys.argv[2]) != 0:
        raise ValueError("delegated guard failed (exit " + sys.argv[2] + ")")
    if raw:
        h = json.loads(raw)["hookSpecificOutput"]
        p = h["permissionDecision"]
        r = h.get("permissionDecisionReason") or ""
        if p not in ("allow", "deny", "ask") or not isinstance(r, str):
            raise ValueError("invalid permission decision")
    else:
        p, r = "allow", ""
except (ValueError, TypeError, KeyError) as e:
    p, r = "deny", "Cursor MCP guard did not complete: " + str(e)
print(json.dumps({"permission": p, "user_message": r, "agent_message": r} if r else {"permission": p}))
sys.exit(2 if p == "deny" else 0)' "$OUT" "$RC"
