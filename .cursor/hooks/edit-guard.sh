#!/usr/bin/env bash
# File-edit guard for Cursor → the repo's edit guard (.claude/hooks/protect-files.sh):
# generated files (tests/data/ratchets.json and the ratchets.d fragments among
# them) and the linked-worktree shared-contract files.
# Cursor's preToolUse sends {"tool_name", "tool_input": {...}, "cwd", ...} and reads
# {"permission": "allow"|"deny", "user_message", "agent_message"}; exit 2 denies
# (https://cursor.com/docs/agent/hooks). Claude's Edit maps onto Cursor's Write
# (https://cursor.com/docs/reference/third-party-hooks), but which tool names a
# string-replace or multi-edit carries is not documented, so hooks.json registers
# this with NO matcher (DAD's review of #3575) and the filter is here:
#   - read-only tools (Read, Grep, Glob, LS, Task, Web*) and Shell (beforeShellExecution →
#     shell-guard.sh) pass untouched;
#   - EditPullRequestLabels is judged by label_change_refusal (add_labels / remove_labels) before that skip;
#   - an MCP call (`MCP:<tool>`: cloud agents do not run beforeMCPExecution, so
#     mcp-guard.sh is registered on preToolUse with matcher ^MCP:, so it alone judges
#     `MCP:<tool>` against the GitHub table, .claude/hooks/github-mcp-guard.sh; this
#     script allows the call without a second run (Wave 20 E71a, #13790);
#   - Delete is judged by path alone (a generated file is refused);
#   - any other tool whose input carries a path, a body or a write shape (code_edit,
#     diff, patch, replacement...) is a write. Its path is read from file_path / path /
#     target_file / filePath, else the first string under any key naming a path, file or
#     target (targetFile, relative_workspace_path, notebook_path...); its body from content /
#     contents / file_text; old_string/new_string, old_str/new_str or edits make it
#     an Edit. A write with no readable path is DENIED (failClosed, not a warning);
#     with no readable body only the path rules run. An unreadable payload is denied.
set -u
DIR=$(cd "$(dirname "$0")/../.." && pwd)
cd "$DIR" || { echo '{"permission": "deny", "user_message": "edit-guard: cannot enter the project directory."}'; exit 2; }
RAW=$(cat)
NORM=$(printf '%s' "$RAW" | python3 -c '
import json, sys
d = json.load(sys.stdin)
tool = str(d.get("tool_name") or "")
ti = d.get("tool_input") or {}
if isinstance(ti, str):
    try: ti = json.loads(ti)
    except Exception: ti = {}
if not isinstance(ti, dict): ti = {}
READ_ONLY = {"Read", "Grep", "Glob", "LS", "Task", "WebFetch", "WebSearch", "Shell", "TodoWrite", "ReadLints"}
if tool.startswith("MCP:"):
    print(json.dumps({"mcp": 1, "tool_name": tool[4:], "tool_input": ti, "agent_id": d.get("agent_id") or d.get("subagent_id") or ""})); sys.exit()
if tool in READ_ONLY:
    print(json.dumps({"skip": 1})); sys.exit()
BODY = ("content", "contents", "file_text")
path = next((ti.get(k) for k in ("file_path", "path", "target_file", "filePath") if isinstance(ti.get(k), str) and ti.get(k)), "")
if not path:   # a key Cursor names differently (targetFile, target_path, relative_workspace_path, notebook_path, filename...)
    path = next((v for k, v in ti.items() if isinstance(v, str) and v and k not in BODY
                 and any(w in k.lower().replace("_", "") for w in ("path", "file", "target"))), "")
old = next((k for k in ("old_string", "old_str") if k in ti), None)
new = next((k for k in ("new_string", "new_str") if k in ti), None)
body = next((k for k in BODY if isinstance(ti.get(k), str)), None)
SHAPE = ("code_edit", "codeedit", "diff", "patch", "new_content", "newcontent", "replacement", "edit", "edits", "instructions")
shaped = any(k.lower() in SHAPE for k in ti)
if tool == "EditPullRequestLabels":
    import os, re
    sys.path.insert(0, os.path.join(os.getcwd(), ".claude", "hooks"))
    from github_rules import is_orchestrator, label_change_refusal, protected_files
    def names(v):
        if v is None: return []
        if isinstance(v, str): return [v]
        if isinstance(v, (list, tuple)): return [str(x) for x in v]
        return [str(v)]
    def protected():
        url = str(ti.get("pr_url") or ti.get("url") or "")
        m = re.search(r"github\.com[:/]([^/]+)/([^/]+)/pull/(\d+)", url)
        if not m: return None
        repo = m.group(2)
        if repo.endswith(".git"): repo = repo[:-4]
        return protected_files("%s/%s" % (m.group(1), repo), int(m.group(3)))
    why = label_change_refusal(names(ti.get("add_labels")), names(ti.get("remove_labels")), is_orchestrator(bool(d.get("agent_id") or d.get("subagent_id"))), protected)
    if why:
        print(json.dumps({"label_deny": why})); sys.exit()
writes = tool in ("Write", "Edit", "MultiEdit", "StrReplace", "Delete") or path or old or new or body or shaped
if not writes:
    print(json.dumps({"skip": 1})); sys.exit()
out = {"tool_input": {"file_path": path}, "cwd": d.get("cwd") or "", "_tool": tool,
       "agent_id": d.get("agent_id") or d.get("subagent_id") or ""}
if tool == "Delete":
    out["tool_name"] = "Delete"
elif ti.get("edits"):
    out["tool_name"] = "MultiEdit"; out["tool_input"]["edits"] = ti["edits"]
elif old or new:
    out["tool_name"] = "Edit"
    out["tool_input"].update({"old_string": ti.get(old) or "", "new_string": ti.get(new) or "", "replace_all": bool(ti.get("replace_all"))})
elif body:
    out["tool_name"] = "Write"; out["tool_input"]["content"] = ti[body]
else:
    out["tool_name"] = "Unknown"   # a shape this adapter does not read (code_edit, a diff): never judged as an empty Write
print(json.dumps(out))') || NORM=""
LEDGER_PY="$DIR/.cursor/hooks/stop-gate.py"
if [ -f "$LEDGER_PY" ] && printf '%s' "$RAW" | grep -Eq 'ready_for_review|ManagePullRequest|"draft"'; then
  printf '%s' "$RAW" | python3 "$LEDGER_PY" --note-tool >/dev/null 2>&1 || true
fi
answer() { python3 -c 'import json,sys; m=sys.argv[2]; print(json.dumps({"permission": sys.argv[1], **({"user_message": m, "agent_message": m} if m else {})}))' "$1" "${2:-}"; }
if [ -z "$NORM" ]; then   # registered failClosed: an unreadable payload must not pass as an allow
  answer deny "edit-guard: could not read this tool payload, so the edit guard could not run."; exit 2
fi
case "$NORM" in *'"label_deny":'*)
  MSG=$(printf '%s' "$NORM" | python3 -c 'import json,sys; print(json.load(sys.stdin)["label_deny"])')
  answer deny "$MSG"; exit 2 ;;
esac
case "$NORM" in '{"skip": 1}') answer allow; exit 0 ;; esac
case "$NORM" in '{"mcp": 1,'*) answer allow; exit 0 ;; esac
FILE=$(printf '%s' "$NORM" | python3 -c 'import json,sys; print(json.load(sys.stdin)["tool_input"]["file_path"])')
TOOL=$(printf '%s' "$NORM" | python3 -c 'import json,sys; print(json.load(sys.stdin)["tool_name"])')
if [ -z "$FILE" ]; then
  answer deny "edit-guard: this file write carries no path the guard can read (file_path / path / target_file), so the generated-file and ratchet rules cannot run. Retry the write with an explicit file path."; exit 2
fi
case "$TOOL" in
  Delete|Unknown)
    # An empty Edit runs the path-only rules (an outright generated file, a worktree's shared-contract
    # file) and matches no content rule, so a gen-block or test:* check cannot misfire on a missing body.
    NORM=$(printf '%s' "$NORM" | python3 -c 'import json,sys; d=json.load(sys.stdin); d["tool_name"]="Edit"; d["tool_input"].update(old_string="", new_string=""); print(json.dumps(d))') ;;
esac
ERR=$(printf '%s' "$NORM" | CLAUDE_PROJECT_DIR="$DIR" bash "$DIR/.claude/hooks/protect-files.sh" 2>&1 >/dev/null); RC=$?
if [ "$RC" = 2 ]; then answer deny "$ERR"; exit 2; fi
if [ "$RC" != 0 ]; then   # a crashed guard is a deny, not a pass (failClosed)
  answer deny "edit-guard: the edit guard failed (exit $RC): ${ERR:-no output}"; exit 2
fi
if [ -f "$LEDGER_PY" ]; then
  if [ -n "${APEX_STATE_DIR:-}" ]; then
    LEDGER_FILE="${APEX_LEDGER_PATH:-$APEX_STATE_DIR/test-ledger.jsonl}"
  else
    LEDGER_FILE="${APEX_LEDGER_PATH:-$DIR/.cursor/state/test-ledger.jsonl}"
  fi
  if [ -s "$LEDGER_FILE" ]; then
    # One spawn: judge the path, and on an allow record an `edit` row that resets its fail streak.
    BLOCK=$(python3 "$LEDGER_PY" --block-path "$FILE" --note-edit)
    BRC=$?
    if [ "$BRC" != 0 ]; then
      [ -n "$(printf '%s' "$BLOCK" | tr -d '[:space:]')" ] || BLOCK="stop BLOCKED; paste the failing assertion into not-run"
      answer deny "$BLOCK"; exit 2
    fi
  fi
fi
answer allow
