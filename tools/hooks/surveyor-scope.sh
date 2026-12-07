#!/usr/bin/env bash
# @doc PreToolUse Write|Edit hook for track-surveyor: writes land only in the circuit pair, scratch/** or artifacts/**.
# @skill survey-track
#
# surveyor-scope.sh — wired from .claude/agents/track-surveyor.md `hooks:`.
# The surveyor's one write is its circuit PAIR (the def and its scenery
# closure) plus scratch/ and artifacts/. Which circuit is the parent's brief —
# a hook cannot read it — so any id passes here and
# `node tools/track/merge-surveyor.mjs <id> <base> <branch>` (surveyor-scope.mjs)
# binds the id at hand-back. Paths are resolved against the repo root of the
# file's own directory, symlinks first, so a link into js/track/ is judged as
# its target. Exit 2 refuses; fails CLOSED on an unreadable payload.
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
    sys.stderr.write("BLOCKED: surveyor-scope could not read the hook payload (fail closed).\n"); sys.exit(2)
if got is None:
    sys.exit(0)
rel, shown = got
OK = re.compile(r"^(js/circuits/(scenery/)?[a-z0-9_-]+\.js|scratch/.+|artifacts/.+)$")
if rel.startswith("..") or not OK.match(rel):
    sys.stderr.write("BLOCKED: %s: track-surveyor writes only js/circuits/<id>.js, js/circuits/scenery/<id>.js, scratch/ and "
                     "artifacts/ (.claude/agents/track-surveyor.md). Report the change for the parent instead.\n" % shown)
    sys.exit(2)
PY
