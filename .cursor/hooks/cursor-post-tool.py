#!/usr/bin/env python3
"""Cursor postToolUse / postToolUseFailure / preCompact adapter (#13524 PR 2).

Advisory: always exits 0. Default postToolUse reuses .claude/hooks/lsp-hint.py
(at most one hint per 5 greps) and passes through .claude/hooks/context-cap.py.
--failure names the canonical usage line after an unknown argument on
open-pr / gh-body / ship-pr / ready-gate / pick-tests. --pre-compact writes
ISSUE/PR/OWNED/FORBIDDEN/ledger/HEAD to compact-state.json. --reinject-after-compact
returns that file once as additional_context and deletes it.
"""
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SCRIPTS = (
    ("open-pr.mjs", "usage: node tools/ci/open-pr.mjs (--issue <n> | --no-issue) --title <title>"),
    ("gh-body.mjs", "usage: node tools/ci/gh-body.mjs (--pr <n> | --issue <n>)"),
    ("ship-pr.mjs", "usage: node tools/ci/ship-pr.mjs --pr <n>"),
    ("ready-gate.mjs", "usage: node tools/ci/ready-gate.mjs [--sha <sha|ref>] [--pr <n>]"),
    ("pick-tests.mjs", "Usage: node tools/ci/pick-tests.mjs [options] [paths…]"),
)
UNKNOWN = re.compile(r"unknown argument|Unknown option", re.I)
GREP_CMD = re.compile(r"(?:^|[\s;&|])(?:grep|rg|egrep|git\s+grep)\b")


def state_dir():
    return os.environ.get("APEX_STATE_DIR") or os.path.join(ROOT, ".cursor", "state")


def emit(ctx=None, user=None):
    out = {}
    if ctx:
        out["additional_context"] = ctx
    if user:
        out["user_message"] = user
    if out:
        print(json.dumps(out))


def load_payload():
    try:
        data = json.load(sys.stdin)
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


def claude_context(stdout):
    text = (stdout or "").strip()
    if not text:
        return ""
    try:
        blob = json.loads(text)
    except Exception:
        return text
    if isinstance(blob, dict):
        inner = blob.get("hookSpecificOutput") or {}
        return str(inner.get("additionalContext") or blob.get("additional_context") or "")
    return ""


def run_hook(script, payload):
    try:
        r = subprocess.run(
            [sys.executable, script],
            input=json.dumps(payload),
            capture_output=True,
            text=True,
            timeout=8,
            cwd=ROOT,
        )
        return r.stdout or ""
    except Exception:
        return ""


def is_grep(data):
    tool = str(data.get("tool_name") or "")
    if tool == "Grep":
        return True
    if tool in ("Shell", "Bash"):
        cmd = str((data.get("tool_input") or {}).get("command") or "")
        return bool(GREP_CMD.search(cmd))
    return False


def hint_allowed():
    path = os.path.join(state_dir(), "lsp-hint-count.json")
    n = 0
    try:
        n = int(json.load(open(path, encoding="utf-8")).get("n") or 0)
    except Exception:
        n = 0
    n += 1
    try:
        os.makedirs(state_dir(), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            json.dump({"n": n}, fh)
    except Exception:
        pass
    return n % 5 == 1


def lsp_payload(data):
    tool = str(data.get("tool_name") or "")
    mapped = "Bash" if tool == "Shell" else tool
    return {
        "hook_event_name": "PostToolUse",
        "tool_name": mapped,
        "tool_input": data.get("tool_input") or {},
        "agent_id": data.get("agent_id") or data.get("subagent_id") or "",
    }


def cap_payload(data):
    out = dict(data)
    out["hook_event_name"] = "PostToolUse"
    if not isinstance(out.get("tool_input"), dict):
        out["tool_input"] = {}
    return out


def post_tool(data):
    bits = []
    if is_grep(data) and hint_allowed():
        hint = claude_context(run_hook(os.path.join(ROOT, ".claude/hooks/lsp-hint.py"), lsp_payload(data)))
        if hint:
            bits.append(hint)
    cap = claude_context(run_hook(os.path.join(ROOT, ".claude/hooks/context-cap.py"), cap_payload(data)))
    if cap:
        bits.append(cap)
    if bits:
        emit("\n".join(bits))


def failure_text(data):
    parts = [
        str(data.get("error_message") or ""),
        str(data.get("tool_output") or ""),
        str((data.get("tool_input") or {}).get("command") or ""),
    ]
    return "\n".join(parts)


def failure(data):
    text = failure_text(data)
    if not UNKNOWN.search(text):
        return
    for name, usage in SCRIPTS:
        if name in text:
            emit(usage)
            return


def brief_text():
    chunks = []
    for path in (
        os.path.join(state_dir(), "brief.txt"),
        os.path.join(ROOT, ".cursor", "state", "brief.txt"),
        os.path.join(state_dir(), "pr-body.txt"),
    ):
        try:
            chunks.append(open(path, encoding="utf-8").read())
        except OSError:
            pass
    env = os.environ.get("APEX_BRIEF") or ""
    if env:
        chunks.append(env)
    return "\n".join(chunks)


def section_paths(text, name):
    want = name.upper()
    mode = None
    out = []
    header = re.compile(r"^(?:#{1,6}\s*)?(OWNED|FORBIDDEN)\b(.*)$", re.I)
    for line in (text or "").splitlines():
        stripped = line.strip()
        m = header.match(stripped)
        if m:
            mode = m.group(1).upper()
            rest = (m.group(2) or "").lstrip(":").strip()
            if mode == want and rest:
                out.extend(rest.replace(",", " ").split())
            continue
        if mode != want or not stripped or stripped.startswith("```") or stripped.startswith("#"):
            if stripped.startswith("```") or stripped.startswith("#"):
                mode = None
            continue
        out.extend(stripped.lstrip("-* ").replace(",", " ").split())
    seen, uniq = set(), []
    for item in out:
        item = item.strip("`")
        if item and item not in seen:
            seen.add(item)
            uniq.append(item)
    return uniq


def issue_of(text):
    m = re.search(r"\bISSUE\s+#?(\d+)\b", text or "", re.I)
    return m.group(1) if m else ""


def pr_of(text):
    m = re.search(r"\bPR\s+#?(\d+)\b", text or "", re.I)
    return m.group(1) if m else ""


def ledger_passes():
    path = os.environ.get("APEX_LEDGER_PATH") or os.path.join(state_dir(), "test-ledger.jsonl")
    passed = []
    try:
        for line in open(path, encoding="utf-8"):
            try:
                row = json.loads(line)
            except Exception:
                continue
            if row.get("result") == "pass" and row.get("file"):
                passed.append(row["file"])
    except OSError:
        pass
    return passed


def git_head():
    try:
        r = subprocess.run(
            ["git", "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            timeout=5,
            cwd=ROOT,
        )
        return (r.stdout or "").strip()
    except Exception:
        return ""


def compact_path():
    return os.path.join(state_dir(), "compact-state.json")


def pre_compact():
    text = brief_text()
    blob = {
        "ISSUE": issue_of(text),
        "PR": pr_of(text),
        "OWNED": section_paths(text, "OWNED"),
        "FORBIDDEN": section_paths(text, "FORBIDDEN"),
        "ledger": ledger_passes(),
        "HEAD": git_head(),
    }
    try:
        os.makedirs(state_dir(), exist_ok=True)
        with open(compact_path(), "w", encoding="utf-8") as fh:
            json.dump(blob, fh, indent=2)
            fh.write("\n")
    except Exception:
        pass
    emit(user="compact-state saved")


def reinject():
    path = compact_path()
    if not os.path.isfile(path):
        return
    try:
        blob = open(path, encoding="utf-8").read()
    except OSError:
        return
    try:
        os.remove(path)
    except OSError:
        pass
    emit("compact-resume:\n" + blob.strip())


def main():
    args = sys.argv[1:]
    data = load_payload()
    if "--pre-compact" in args:
        pre_compact()
    elif "--reinject-after-compact" in args:
        reinject()
    elif "--failure" in args:
        failure(data)
    else:
        post_tool(data)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass
    sys.exit(0)
