#!/usr/bin/env python3
"""Cursor beforeReadFile guard (#13524 PR 2).

Deny a Read under .cursor/hooks/ or .claude/hooks/ unless the brief's OWNED
includes hooks. Allow monolith reads (js/game.js, index.html,
js/render/three/tlx.js) and append a log line. failClosed is false; a crash
still prints allow.
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HOOK_DIR = re.compile(r"(^|/)\.(cursor|claude)/hooks(/|$)")
MONOLITH = ("js/game.js", "index.html", "js/render/three/tlx.js")
DENY_MSG = (
    "Hooks are read-only infra; reply in 1 line to stop-gate nags instead of inspecting hook source."
)


def state_dir():
    return os.environ.get("APEX_STATE_DIR") or os.path.join(ROOT, ".cursor", "state")


def emit(permission, message=None):
    out = {"permission": permission}
    if message:
        out["user_message"] = message
    print(json.dumps(out))


def rel_of(path):
    raw = str(path or "")
    if not raw:
        return ""
    if os.path.isabs(raw):
        try:
            raw = os.path.relpath(raw, ROOT)
        except Exception:
            pass
    raw = raw.replace(os.sep, "/")
    while raw.startswith("./"):
        raw = raw[2:]
    return raw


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
    env = os.environ.get("APEX_OWNED") or os.environ.get("APEX_BRIEF") or ""
    if env:
        chunks.append(env)
    return "\n".join(chunks)


def owned_includes_hooks(text):
    blob = text or ""
    if re.search(r"(?im)^(?:#{1,6}\s*)?OWNED\b", blob) and re.search(r"hooks", blob, re.I):
        return True
    if re.search(r"\.cursor/hooks|\.claude/hooks", blob):
        return True
    return False


def log_monolith(rel):
    try:
        os.makedirs(state_dir(), exist_ok=True)
        with open(os.path.join(state_dir(), "read-guard.log"), "a", encoding="utf-8") as fh:
            fh.write("monolith-read %s\n" % rel)
    except Exception:
        pass


def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        emit("allow")
        return
    if not isinstance(data, dict):
        emit("allow")
        return
    rel = rel_of(data.get("file_path") or data.get("path") or "")
    if HOOK_DIR.search(rel) or rel in (".cursor/hooks.json",):
        if owned_includes_hooks(brief_text()):
            emit("allow")
            return
        emit("deny", DENY_MSG)
        return
    if rel in MONOLITH or any(rel.endswith("/" + m) for m in MONOLITH):
        log_monolith(rel)
    emit("allow")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        emit("allow")
    sys.exit(0)
