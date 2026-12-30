#!/bin/bash
# PreToolUse table for the GitHub MCP tools — ONE script behind three doors: .claude/settings.json (matcher below),
# .cursor/hooks/mcp-guard.sh and .codex/hooks/mcp-guard.sh (Cursor sends the bare tool name and tool_input as a JSON
# string; Codex normalises its hosted spelling first). GUARDED must stay identical to the Codex matcher; the Claude
# matcher holds GUARDED minus BODY_ONLY and CONNECTOR_ONLY (Claude's GitHub MCP is retired; writes use bash-guard.py).
#
#   DENY  merge_pull_request, enable_pr_auto_merge, disable_pr_auto_merge
#         (no session merges or arms: land.yml lands — AGENTS.md §Coordination)
#   DENY  push_files, create_or_update_file, delete_file, create_branch, CONNECTOR_ONLY (Git Data: blob/tree/commit/ref)
#         (a file or ref write on the admin token lands on any branch with no PR, no CI, no pre-push; #12852)
#   DENY  update_pull_request_branch (sync through tools/ci/sync-pr.mjs)
#   DENY  actions_run_trigger: any *cancel* / *rerun* method, run_workflow of
#         pages.yml / ci.yml; the ORCHESTRATOR (steward §CI; github_rules.is_orchestrator) passes cancel_workflow_run (never force_cancel, D-064), rerun_failed_jobs, ci.yml, deploy-branch pages.yml
#   ASK   update_pull_request with state "closed"
#   DENY  issue_write / update_issue whose `labels` (it REPLACES the list) differs from the live labels by anything
#         but ONE name (live from `gh api`; unknown → ask); then the label and body rules bash-guard.py enforces, from
#         ONE table (.claude/hooks/github_rules.py): config-ok / hold added or removed (the orchestrator adds config-ok
#         on a PR with no PROTECTED path, D-042), priority / ratchet-raise added by any session but the orchestrator,
#         and a body starting `decision:` on any comment, review, issue or PR write
#   ALLOW the rest, draft→ready included: the Plan gate and CI check a flip.
# PreToolUse JSON out; an unreadable payload or a guarded call with a non-object input is a deny (fail closed).
command -v python3 >/dev/null 2>&1 || { echo "BLOCKED: github-mcp-guard needs python3 (fail closed)." >&2; exit 2; }
python3 /dev/fd/3 "$(cd "$(dirname "$0")" && pwd)" 3<<'PY'
import json, os, re, subprocess, sys
sys.path.insert(0, sys.argv[1])
from github_rules import is_orchestrator, protected_files, label_change_refusal, create_labels_refusal, body_refusal
BODY_ONLY = "add_issue_comment|create_pull_request|pull_request_review_write|add_comment_to_pending_review|add_reply_to_pull_request_comment|create_issue|update_issue"; CONNECTOR_ONLY = "create_blob|create_tree|create_commit|update_ref"
GUARDED = re.compile(r"__(merge_pull_request|enable_pr_auto_merge|disable_pr_auto_merge|update_pull_request|update_pull_request_branch|issue_write|actions_run_trigger|push_files|create_or_update_file|create_branch|delete_file|add_issue_comment|create_pull_request|pull_request_review_write|add_comment_to_pending_review|add_reply_to_pull_request_comment|create_issue|update_issue|create_blob|create_tree|create_commit|update_ref)$")
def emit(decision, reason):
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": decision, "permissionDecisionReason": reason}}))
    sys.exit(0)
try:
    d = json.load(sys.stdin)
    if not isinstance(d, dict): raise ValueError
except Exception:
    sys.stderr.write("BLOCKED: github-mcp-guard could not read the hook payload, so this GitHub call is refused (fail closed).\n"); sys.exit(2)
name = str(d.get("tool_name") or "")
if name.startswith("MCP:"):
    name = name[4:]                                    # Cursor's preToolUse spelling in a cloud agent
if name and "__" not in name:
    name = "mcp__github__" + name                      # Cursor's bare name
ti = d.get("tool_input", {})
if isinstance(ti, str):
    try: ti = json.loads(ti or "{}")
    except Exception: ti = None                         # unparsable: refused below for a guarded tool
if not name or not GUARDED.search(name):
    sys.exit(0)
if not isinstance(ti, dict):
    emit("deny", "github-mcp-guard could not read this call's input (not an object), so it is refused (fail closed).")
op = name.rsplit("__", 1)[-1]
orch = is_orchestrator(bool(d.get("agent_id")))
WHY = "A GitHub MCP write is recorded as Bryce's own act, the same as a gh api write (bash-guard.py), so not this one: "
def slug():
    o, r = ti.get("owner"), ti.get("repo")
    if o and r: return "%s/%s" % (o, r)
    try:
        url = subprocess.run(["git", "config", "--get", "remote.origin.url"], capture_output=True, text=True, timeout=3).stdout.strip()
        m = re.search(r"github\.com[:/]([^/]+)/([^/.]+)", url)
        return "%s/%s" % (m.group(1), m.group(2)) if m else None
    except Exception:
        return None
if op in ("merge_pull_request", "enable_pr_auto_merge", "disable_pr_auto_merge"):
    emit("deny", "No session merges, arms or disarms (AGENTS.md §Coordination): add the `land` label; land.yml's gate arms auto-merge with the MERGE method. `hold` is the only veto.")
if op in ("push_files", "create_or_update_file", "create_branch", "delete_file") or op in CONNECTOR_ONLY.split("|"):
    emit("deny", op + (" publishes through the Git Data API and skips .githooks/pre-push and every guard: use `git push` (a 401: refresh auth or hand off; steward vendors.md §Codex thread Push 401)." if op in CONNECTOR_ONLY.split("|") else " writes repository contents through the API: on the admin token it lands on any branch with no PR and no CI. Commit on a cursor/* branch and push."))
if op == "update_pull_request_branch":
    emit("deny", "update-branch merges the base on GitHub as the token's owner; sync through `node tools/ci/sync-pr.mjs <branch>` instead.")
if op == "actions_run_trigger":
    m, wf, ref = str(ti.get("method") or "").strip().lower(), os.path.basename(str(ti.get("workflow_id") or "").strip().lower()), re.sub(r"^refs/heads/", "", str(ti.get("ref") or "").strip())
    if orch and (m in ("cancel_workflow_run", "rerun_failed_jobs") or (m == "run_workflow" and not wf.isdigit() and (wf in ("ci.yml", "ci.yaml") or ref == "claude/f1-game-project-26h3ng"))):
        sys.exit(0)
    if "force" in m: emit("deny", "No role force-cancels an Actions run (D-064), the orchestrator included: its one cancel is cancel_workflow_run (skill `dispatcher` references/ci-run-acts.md).")
    if "cancel" in m: emit("deny", "WORKERS NEVER CANCEL AN ACTIONS RUN (AGENTS.md §Coordination): a queued run holds no slot; your superseded run is replaced by your next push. Only the orchestrator cancels (skill `steward` §CI).")
    if "rerun" in m: emit("deny", "The orchestrator re-runs FAILED jobs only (rerun_failed_jobs), for a verdict on an infra failure (skill `steward` §CI); a worker never re-runs from a session (`node tools/ci/ci-rerun.mjs`: a run cancelled with zero failures, once).")
    if m == "run_workflow" and (wf in ("pages.yml", "pages.yaml", "ci.yml", "ci.yaml") or wf.isdigit()):
        emit("deny", "pages.yml is the release train and ci.yml runs on the PR: only the orchestrator dispatches them, by file name, pages.yml on the deploy branch only (" + wf + " @ " + ref + "; skill `steward` §CI).")
    sys.exit(0)
why = body_refusal([ti.get(k) for k in ("body", "comment") if ti.get(k) is not None])
if why: emit("deny", WHY + why)
if op == "update_pull_request" and str(ti.get("state") or "").strip().lower() == "closed":
    emit("ask", "This call CLOSES a pull request. Closing someone else's PR loses its CI and its owner's work; confirm it is yours or abandoned.")
if op not in ("issue_write", "create_issue", "update_issue", "create_pull_request") or ti.get("labels") is None:
    sys.exit(0)
labels = ti.get("labels")
names = sorted({str(x).strip().lower() for x in (labels if isinstance(labels, (list, tuple)) else [labels]) if str(x).strip()})
number = next((ti.get(k) for k in ("issue_number", "issueNumber", "number") if ti.get(k) is not None), None)
if op in ("create_issue", "create_pull_request") or str(ti.get("method") or "update").strip().lower() == "create" or number is None:
    why = create_labels_refusal(names, orch)
    why and emit("deny", WHY + why)
    sys.exit(0)
s, cur = slug(), None
if s:
    try:
        r = subprocess.run(["gh", "api", "repos/%s/issues/%d" % (s, int(number)), "--jq", '[.labels[].name] | join("\\n")'], capture_output=True, text=True, timeout=12)
        cur = [x.strip().lower() for x in r.stdout.splitlines() if x.strip()] if r.returncode == 0 else None
    except Exception:
        cur = None
how = "Read the live labels (`gh api repos/{o}/{r}/issues/<n> --jq '[.labels[].name]'`) and add or remove ONE name per call with gh api REST (skill `steward` `references/labels.md`); never send a whole list."
if cur is None:
    emit("ask", "This `labels` list REPLACES the labels and the live ones could not be read, so the one-label rule cannot be checked. " + how)
add, gone = [x for x in names if x not in cur], [x for x in sorted(set(cur)) if x not in names]
if len(add) + len(gone) > 1:
    emit("deny", "issue_write labels REPLACES the list, so it may differ from the live labels by exactly ONE name. Live: [" + ", ".join(sorted(set(cur))) + "]; this list would add [" + ", ".join(add) + "] and remove [" + ", ".join(gone) + "]. " + how)
why = label_change_refusal(add, gone, orch and not gone, lambda: protected_files(s, number))
why and emit("deny", WHY + why)
sys.exit(0)
PY
rc=$?
case "$rc" in 0|2) exit "$rc" ;; *) echo "BLOCKED: github-mcp-guard failed with exit $rc, so this GitHub call is refused (fail closed)." >&2; exit 2 ;; esac
