#!/usr/bin/env bash
# @doc Separate JavaScript debugger MCP wrapper: serve, serve-http, call, status, list-tools and parent-only smoke.
# @skill js-debugger
# .mcp.json / .cursor/mcp.json → (via output-level-mcp.sh) bash tools/mcp/js-debugger-mcp.sh serve
# Cloud without auto-loaded catalog: ./tools/mcp/js-debugger-mcp.sh call …
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
# Bounded wait for the SessionStart `npm install` (stderr only; stdout is JSON-RPC).
# The debugger graph is node:-only today, but a stray bare import still becomes
# CONNECTION_CLOSED at session start without this wait + exit line.
. "$ROOT/tools/mcp/mcp-preflight.sh"
mcp_preflight
# The daemon owns attached targets and must receive the caller's shutdown signal.
if [[ "${1:-}" == serve-http ]]; then
  exec node "$ROOT/tools/mcp/js-debugger-cli.mjs" "$@"
fi
# Keep the loader error hint for stdio clients that observe CONNECTION_CLOSED.
# Only an uncaught error gets it: node ends that report with its `Node.js vX`
# footer, which a refused `call` or usage error (a clean non-zero exit) never
# prints, so those are not blamed on a missing install (#10978 row 2; same
# pattern as apex-tools-mcp.sh). Node is a background child so the wrapper can
# forward TERM/INT/HUP: a signal to the bash pid alone used to orphan it (#16050).
# `<&0` keeps the JSON-RPC stdin (a plain `&` would read /dev/null).
node "$ROOT/tools/mcp/js-debugger-cli.mjs" "$@" <&0 2> >(awk '
  { print; fflush() }
  /^Node\.js v[0-9]/ { print "js-debugger-mcp: node entry crashed (loader error above; ERR_MODULE_NOT_FOUND means run: npm install)"; fflush() }
' >&2) &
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
exit "$rc"
