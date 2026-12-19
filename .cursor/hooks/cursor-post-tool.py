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
    resumed = take_compact()  # folded --reinject-after-compact: saves one Python spawn per tool
    if resumed:
        bits.append(resumed)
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


ENOENT = re.compile(r"ENOENT|no such file|file not found|not found in the workspace", re.I)
STR_REPLACE_FAIL = re.compile(
    r"string to replace was not found|old_string.*not found|match failure|did not match|multiple occurrences",
    re.I,
)
NODE_TEST_FAIL = re.compile(r"tests failed|#\s*fail(?:ures)?\s+[1-9]|not ok\b", re.I)
RATCHET_FAIL = re.compile(r"ratchets\.mjs|\b(?:UNBOOKED|OVER)\s+\S+.*ceiling", re.I)
GUARD_BLOCK = re.compile(
    r"shell-guard|bash-guard|blocked by a hook|Hooks are read-only|permission.*deny|edit-guard|protect-files",
    re.I,
)
LINE_NUM = re.compile(r"line\s+(\d+)", re.I)


def glob_stem(path):
    base = os.path.basename(str(path or "").strip())
    if not base:
        return ""
    stem, _ext = os.path.splitext(base)
    return stem or base


def recovery_hint(data):
    text = failure_text(data)
    tool = str(data.get("tool_name") or "")
    tin = data.get("tool_input") or {}

    if tool == "Read" and ENOENT.search(text):
        stem = glob_stem(tin.get("path"))
        if stem:
            return 'Recovery: Read ENOENT — try Glob("**/' + stem + '*") to find the real path.'
        return "Recovery: Read ENOENT — try Glob with the filename stem instead of guessing the path."

    if tool in ("StrReplace", "Write", "Edit", "MultiEdit") and STR_REPLACE_FAIL.search(text):
        path = str(tin.get("path") or tin.get("file_path") or "")
        m = LINE_NUM.search(text) or LINE_NUM.search(str(tin.get("old_string") or ""))
        if m:
            line = max(1, int(m.group(1)))
            off = max(1, line - 10)
            return (
                "Recovery: StrReplace/Write mismatch — Read "
                + (path or "<file>")
                + f" offset={off} limit=40, then patch the exact lines."
            )
        return (
            "Recovery: StrReplace/Write mismatch — Read "
            + (path or "the target file")
            + " with a small offset/limit=40 around your edit, then retry."
        )

    cmd_in = str(tin.get("command") or "")
    is_test_cmd = tool in ("Shell", "Bash") and re.search(
        r"\bnode\b.*--test\b|tooling-fast\.mjs", cmd_in
    )
    if is_test_cmd or (tool in ("Shell", "Bash") and NODE_TEST_FAIL.search(text)):
        cmd = cmd_in or text
        m = re.search(r"node --test\s+(\S+\.mjs)", cmd)
        if m:
            return (
                "Recovery: node --test failed — rerun one file: `node --test "
                + m.group(1)
                + " --test-name-pattern=<name>`."
            )
        return (
            "Recovery: node --test failed — rerun a single test file with "
            "`--test-name-pattern` on the failing subtest."
        )

    if RATCHET_FAIL.search(text):
        return (
            "Recovery: ratchet UNBOOKED/OVER — run `node tools/ci/ratchet-explain.mjs --changed` "
            "or inspect `tests/data/ratchets.d/` for the booked ceiling."
        )

    if tool in ("Shell", "Bash") and GUARD_BLOCK.search(text):
        return (
            "Recovery: shell-guard/hook blocked this command — read the denial reason "
            "in tool_output (do not rerun the same command)."
        )

    return ""


def failure(data):
    hint = recovery_hint(data)
    if hint:
        emit(hint)
        return
    text = failure_text(data)
    if not UNKNOWN.search(text):
        return
    for name, usage in SCRIPTS:
        if name in text:
            emit(usage)
            return


def brief_text():
    chunks = []
    seen = set()
    for path in (
        os.path.join(state_dir(), "brief.txt"),
        os.path.join(ROOT, ".cursor", "state", "brief.txt"),
        os.path.join(state_dir(), "pr-body.txt"),
    ):
        real = os.path.realpath(path)
        if real in seen:
            continue
        seen.add(real)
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
    # A section ends at the next brief label ("Plan:", "ISSUE 123", "TASK ..."), not only at # or ```.
    section_end = re.compile(r"^(?:[-*]\s*)?(?:[A-Z][A-Za-z0-9_-]*(?:\s+[A-Za-z0-9_-]+){0,3}\s*:(?:\s|$)|(?:ISSUE|PR)\s+#?\d)")
    for line in (text or "").splitlines():
        stripped = line.strip()
        m = header.match(stripped)
        if m:
            mode = m.group(1).upper()
            rest = (m.group(2) or "").lstrip(":").strip()
            if mode == want and rest:
                out.extend(rest.replace(",", " ").split())
            continue
        if stripped.startswith("```") or stripped.startswith("#") or section_end.match(stripped):
            mode = None
            continue
        if mode != want or not stripped:
            continue
        item = stripped.lstrip("-* ")
        for tok in item.replace(",", " ").split():
            tok = tok.strip("`")
            if "/" in tok or "." in tok or "*" in tok:
                out.append(tok)
        continue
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
            if row.get("result") == "pass" and row.get("file") and row["file"] not in passed:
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
        emit(user="compact-state NOT saved")
        return
    emit(user="compact-state saved")


CONSUMED = "compact-state.consumed"


def take_compact():
    """Return the saved compact state once, or "" when there is none (or it was already delivered)."""
    path = compact_path()
    if not os.path.isfile(path):
        return ""
    try:
        blob = open(path, encoding="utf-8").read()
    except OSError:
        return ""
    if not blob.strip():
        return ""  # emptied by an earlier delivery that could not delete the file
    try:
        os.remove(path)
    except OSError:
        # Cannot delete (e.g. read-only dir): rename aside so the state is still single-shot.
        try:
            os.replace(path, os.path.join(os.path.dirname(path), CONSUMED))
        except OSError:
            # Rename needs a writable dir; truncating needs only a writable file.
            try:
                open(path, "w", encoding="utf-8").close()
            except OSError:
                return ""  # cannot mark it consumed: stay silent rather than repeat it on every tool
    return "compact-resume:\n" + blob.strip()


def reinject():
    ctx = take_compact()
    if ctx:
        emit(ctx)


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
