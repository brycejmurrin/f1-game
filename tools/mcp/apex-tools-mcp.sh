#!/usr/bin/env bash
# @doc Cursor / Cloud stdio entry for the `apex_*` MCP (`.mcp.json` → `serve`); `help`/`call`/`smoke` from a shell.
# @skill check-changes
# apex-tools-mcp.sh — Cursor / Cloud entry for the apex_* tools MCP.
# .mcp.json → command tools/mcp/apex-tools-mcp.sh args ["serve"]
# Cloud without auto-loaded .mcp.json: ./tools/mcp/apex-tools-mcp.sh call …
set -euo pipefail
# Resolve through symlinks so a Cursor Cloud /agent/tools/mcp shim still finds the repo root.
SOURCE="${BASH_SOURCE[0]}"
while [ -L "$SOURCE" ]; do
  DIR="$(cd "$(dirname "$SOURCE")" && pwd)"
  SOURCE="$(readlink "$SOURCE")"
  case "$SOURCE" in
    /*) ;;
    *) SOURCE="$DIR/$SOURCE" ;;
  esac
done
ROOT="$(cd "$(dirname "$SOURCE")/../.." && pwd)"
# Cloud agents may spawn the wrapper with cwd=/agent (multi-root). Always run
# from the repo so relative child paths and scratch/artifacts resolve.
cd "$ROOT"
# Bounded wait for the SessionStart `npm install` (stderr only; stdout is JSON-RPC).
. "$ROOT/tools/mcp/mcp-preflight.sh"
mcp_preflight
# Not `exec`: when the node entry fails to load (missing dependency, syntax
# error) name the cause and the fix on stderr instead of leaving a bare
# CONNECTION_CLOSED. Only an uncaught error gets the hint: node ends that
# report with its `Node.js vX` footer, which a refused `call` (a clean non-zero
# exit with a JSON result) never prints (#8565 row 2).
# Node runs as a background child so the wrapper can forward TERM/INT/HUP to it;
# a signal to the bash pid alone used to orphan node (#8565 row 1). `<&0` keeps
# the JSON-RPC stdin (a non-interactive `&` would read /dev/null).
err_dir="$(mktemp -d)"
trap 'rm -rf "$err_dir"' EXIT
err_fifo="$err_dir/stderr.fifo"
mkfifo "$err_fifo"
awk '
  { print; fflush() }
  /^Node\.js v[0-9]/ { print "apex-tools-mcp: node entry crashed (error above; ERR_MODULE_NOT_FOUND means run: npm install)"; fflush() }
' <"$err_fifo" >&2 &
awk_pid=$!
node "$ROOT/tools/mcp/apex-tools-mcp.mjs" "$@" <&0 2>"$err_fifo" &
child=$!
for sig in TERM INT HUP; do
  # shellcheck disable=SC2064  # bind $sig now
  trap "kill -$sig $child 2>/dev/null || true" "$sig"
done
rc=0
wait "$child" || rc=$?
# A trapped signal interrupts `wait` (rc > 128) before node has exited: wait again.
while (( rc > 128 )) && kill -0 "$child" 2>/dev/null; do
  rc=0
  wait "$child" || rc=$?
done
wait "$awk_pid" 2>/dev/null || true
exit "$rc"
