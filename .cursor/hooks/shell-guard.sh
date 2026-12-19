#!/usr/bin/env bash
# Shell-command guard for the non-Claude hosts → the repo's Bash guard
# (.claude/hooks/bash-guard.sh: the kill scan, the subagent browser ban, the
# commit-gate bypasses and the gh cancel/merge/ready refusals every agent host
# must obey). Cursor's beforeShellExecution sends {"command", "cwd", ...} and
# reads {"permission": "allow"|"deny"|"ask", "user_message", "agent_message"};
# Codex's PreToolUse sends Claude's shape {"tool_input": {"command"}} and reads
# Claude's hookSpecificOutput (https://cursor.com/docs/agent/hooks). Cursor's
# per-call payloads carry no subagent id. subagentStart (cloud delivers it) records
# one in $APEX_STATE_DIR/cursor-subagent-id, or .cursor/state/, and subagentStop
# clears it. A shell call with no id passes that marker through as agent_id so
# rule_subagent runs. Exit 2
# blocks in every host. For Cursor the guard's answer is mapped onto Cursor's
# flat JSON, so the agent reads WHY (stderr alone reaches only the hook log).
# The commit gate is .githooks/pre-commit and the push rules .githooks/pre-push
# for every host; this adapter's timeout in .cursor/hooks.json and
# .codex/hooks.json is 30 s like Claude's.
# afterShellExecution (command + output) appends node --test rows to the session
# ledger (.cursor/hooks/stop-gate.py). beforeShellExecution denies a command that
# touches a test file, or its production target, after that file has failed 3
# times. A missing stop-gate.py (the adapter fixture copies this script alone)
# skips the ledger; it never replaces a bash-guard denial.
set -u
DIR=$(cd "$(dirname "$0")/../.." && pwd)
RAW=$(cat)
# afterShellExecution carries the command's output. Record and return; the
# command already finished, so this path does not deny.
if printf '%s' "$RAW" | python3 -c 'import json,sys
try:
    d=json.load(sys.stdin)
except Exception:
    sys.exit(1)
name=str(d.get("hook_event_name") or "")
after=name=="afterShellExecution" or (name=="" and "output" in d and "command" in d and "tool_input" not in d)
sys.exit(0 if after else 1)'; then
  LEDGER_PY=$(cd "$(dirname "$0")" && pwd)/stop-gate.py
  if [ -f "$LEDGER_PY" ]; then
    printf '%s' "$RAW" | python3 "$LEDGER_PY" --record >/dev/null 2>&1 || true
  fi
  exit 0
fi
MARKER="${APEX_STATE_DIR:-$DIR/.cursor/state}/cursor-subagent-id"
export APEX_SUBAGENT_MARKER="$MARKER"
KIND=$(printf '%s' "$RAW" | python3 -c '
import json,sys
try:
    d=json.load(sys.stdin)
except Exception:
    print("shell"); raise SystemExit
if not isinstance(d, dict):
    print("shell"); raise SystemExit
name=str(d.get("hook_event_name") or "")
if name=="subagentStart" or (not name and d.get("subagent_id") and d.get("subagent_type") and "command" not in d and "tool_input" not in d):
    print("start"); raise SystemExit
if name=="subagentStop" or (not name and d.get("subagent_type") and str(d.get("status") or "") in ("completed","error","aborted") and "command" not in d and "tool_input" not in d):
    print("stop"); raise SystemExit
print("shell")
') || KIND=""
if [ "$KIND" = "start" ]; then
  DENY=$(printf '%s' "$RAW" | python3 -c '
import json, os, re, sys
d = json.load(sys.stdin)
m = str(d.get("subagent_model") or "")
t = str(d.get("subagent_type") or "")
state = os.environ.get("APEX_STATE_DIR") or os.path.join(os.getcwd(), ".cursor/state")
# bare grok-4.7 is NOT listed: launch-a-cloud-agent asks for model "grok-4.7" on pr-reviewer
if re.search(r"(^|[^A-Za-z0-9])(sonnet|haiku|opus)([^A-Za-z0-9]|$)", m, re.I):
    print("Invalid Cursor subagent model slug %s; omit model or use composer-2.5 / grok-4.7." % m)
elif t in ("worker", "generalPurpose", "general-purpose") and os.path.exists(os.path.join(state, "cursor-parent-guard-block")):
    print("Parent hit a guard or ledger block; do not hand the edit to a writing child. Quote the refusal and stop.")
')
  if [ -n "$DENY" ]; then
    python3 -c 'import json,sys; print(json.dumps({"permission":"deny","user_message":sys.argv[1]}))' "$DENY"
    exit 2
  fi
  mkdir -p "$(dirname "$MARKER")"
  printf '%s' "$RAW" | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.stdout.write(str(d.get("subagent_id") or "subagent"))' > "$MARKER"
  echo '{"permission":"allow"}'
  exit 0
fi
if [ "$KIND" = "stop" ]; then
  rm -f "$MARKER"
  echo '{}'
  exit 0
fi
NORM=$(printf '%s' "$RAW" | python3 -c '
import json,os,sys
d=json.load(sys.stdin)
def marker():
    try:
        return open(os.environ.get("APEX_SUBAGENT_MARKER") or "").read().strip()
    except Exception:
        return ""
aid=d.get("agent_id") or d.get("subagent_id") or ""
if not str(aid).strip():
    aid=marker()
if not isinstance(d.get("tool_input"), dict):
    d={"tool_name":"Bash","tool_input":{"command":d.get("command","")},"cwd":d.get("cwd",""),"_cursor":1,"agent_id":aid}
else:
    d["agent_id"]=aid or d.get("agent_id") or ""
print(json.dumps(d))') || NORM=""
if [ -z "$NORM" ]; then   # an unreadable payload is a deny in both shapes, never a silent pass
  echo "shell-guard: could not read the hook payload; the Bash guard did NOT run." >&2
  echo '{"permission": "deny", "user_message": "shell-guard: could not read the hook payload; the Bash guard did NOT run.", "agent_message": "shell-guard: could not read the hook payload; the Bash guard did NOT run."}'
  exit 2
fi
LEDGER_PY=$(cd "$(dirname "$0")" && pwd)/stop-gate.py
if [ -f "$LEDGER_PY" ] && printf '%s' "$NORM" | grep -Eq 'ready_for_review|gh pr ready|draft'; then
  printf '%s' "$NORM" | python3 "$LEDGER_PY" --note-command >/dev/null 2>&1 || true
fi
CURSOR=$(printf '%s' "$NORM" | grep -q '"_cursor": 1' && echo 1)
# The command runs in the payload's cwd; the guard's /proc reads must too.
CWD=$(printf '%s' "$NORM" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("cwd") or "")')
[ -n "$CWD" ] && [ -d "$CWD" ] && cd "$CWD"
ERR=$(mktemp); trap 'rm -f "$ERR"' EXIT
OUT=$(printf '%s' "$NORM" | CLAUDE_PROJECT_DIR="$DIR" bash "$DIR/.claude/hooks/bash-guard.sh" 2>"$ERR"); RC=$?
# A guard that crashed (any exit but 0 or 2) is a deny, never a pass (DAD's review of #3575).
if [ "$RC" != 0 ] && [ "$RC" != 2 ]; then
  echo "shell-guard: bash-guard.sh failed (exit $RC); the Bash guard did not finish, so this command is refused." >>"$ERR"
  RC=2
fi
# A bash-guard denial stands. The ledger blocks only a command that guard allowed.
if [ "$RC" != 2 ] && [ -f "${LEDGER_PY:-}" ]; then
  if [ -n "${APEX_STATE_DIR:-}" ]; then
    LEDGER_FILE="${APEX_LEDGER_PATH:-$APEX_STATE_DIR/test-ledger.jsonl}"
  else
    LEDGER_FILE="${APEX_LEDGER_PATH:-$DIR/.cursor/state/test-ledger.jsonl}"
  fi
  if [ -s "$LEDGER_FILE" ]; then
    BLOCK=$(printf '%s' "$NORM" | python3 "$LEDGER_PY" --block-command)
    BRC=$?
    if [ "$BRC" != 0 ]; then
      [ -n "$(printf '%s' "$BLOCK" | tr -d '[:space:]')" ] || BLOCK="stop BLOCKED; paste the failing assertion into not-run"
      printf '%s\n' "$BLOCK" >"$ERR"
      RC=2
      OUT=""
    fi
  fi
fi
if [ "$CURSOR" != 1 ]; then
  if [ "$RC" = 2 ] && [ -z "$OUT" ]; then
    python3 -c 'import json,sys; print(json.dumps({"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":sys.argv[1]}}))' "$(tr -d "\r" <"$ERR")"
    exit 2
  fi
  cat "$ERR" >&2
  [ -n "$OUT" ] && printf '%s\n' "$OUT"
  exit "$RC"
fi
python3 -c '
import json, sys
rc, out, err = int(sys.argv[1]), sys.argv[2].strip(), open(sys.argv[3]).read().strip()
h = {}
try:
    h = (json.loads(out).get("hookSpecificOutput") or {}) if out else {}
except Exception:
    h = {}
p = "deny" if rc == 2 else (h.get("permissionDecision") or "allow")
msg = (err if rc == 2 else "") or h.get("permissionDecisionReason") or h.get("additionalContext") or ""
print(json.dumps({"permission": p, "user_message": msg, "agent_message": msg} if msg else {"permission": p}))
sys.exit(2 if p == "deny" else 0)' "$RC" "$OUT" "$ERR"
