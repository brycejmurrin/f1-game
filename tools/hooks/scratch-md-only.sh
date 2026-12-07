#!/usr/bin/env bash
# @doc PreToolUse Write|Edit hook for the surface reviewer: the only writable path is scratch/**.md (its report).
# @skill agent-config
#
# scratch-md-only.sh — wired from .claude/agents/surface-reviewer.md `hooks:`.
# The reviewer owns nothing; its report is its one file. Resolved against the
# repo root of the target's directory (symlinks first). Exit 2 refuses; fails
# CLOSED on an unreadable payload. Bash writes are refused by readonly-bash.sh.
set -u
# the script arrives on fd 3 so the hook payload keeps stdin
dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
python3 /dev/fd/3 "$dir" 3<<'PY'
import importlib.util, os, re, sys
spec = importlib.util.spec_from_file_location("hook_path", os.path.join(sys.argv[1], "hook-path.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
try:
    got = mod.resolve(sys.stdin)
except mod.PayloadError:
    sys.stderr.write("BLOCKED: scratch-md-only could not read the hook payload (fail closed).\n"); sys.exit(2)
if got is None:
    sys.exit(0)
rel, shown = got
if rel.startswith("..") or not re.match(r"^scratch/.+\.md$", rel):
    sys.stderr.write("BLOCKED: %s: surface-reviewer writes only its report, scratch/**.md "
                     "(.claude/agents/surface-reviewer.md). Put the finding in the report instead.\n" % shown)
    sys.exit(2)
PY
