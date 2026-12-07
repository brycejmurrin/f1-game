# @doc Shared PreToolUse path resolver: payload parse, realpath, nearest existing dir, git toplevel.
#
# hook-path.py — the one payload-to-repo-relative-path resolver for the
# per-agent write hooks (scratch-md-only.sh, surveyor-scope.sh). Each hook
# keeps its own allow regex and its own BLOCKED text. The hook script arrives
# on fd 3 so this module's caller still has the payload on stdin.
# Fail closed: an unreadable payload raises PayloadError; the hook writes its
# own message and exits 2. An empty path returns None (the hook exits 0).
import json, os, subprocess


class PayloadError(Exception):
    pass


def resolve(stream):
    try:
        d = json.load(stream)
        ti = d.get("tool_input") or {}
        f = ti.get("file_path") or ti.get("notebook_path") or ""
        if not isinstance(f, str):
            raise ValueError
    except Exception:
        raise PayloadError from None
    if not f:
        return None
    f = os.path.realpath(f)
    d_ = os.path.dirname(f)
    while d_ and d_ != "/" and not os.path.isdir(d_):
        d_ = os.path.dirname(d_)
    try:
        root = subprocess.run(
            ["git", "-C", d_, "rev-parse", "--show-toplevel"],
            capture_output=True, text=True).stdout.strip()
    except Exception:
        root = ""
    rel = os.path.relpath(f, root).replace(os.sep, "/") if root else ".."
    return rel, (rel if root else f)
