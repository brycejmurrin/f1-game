#!/usr/bin/env bash
# @doc Set the Playwright browser cache and check repository MCP readiness without launching Chromium.
# @skill check-changes
# Idempotent checks after cloud-agent-install / environment build. Exit 0 when
# the repo MCP wrappers are callable; warns (does not fail the build) on optional
# gaps so a restricted egress snapshot still passes install.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  cat <<'EOF'
usage: bash tools/env/ensure-mcp-ready.sh [--strict] [--help]

  --strict   exit 1 when a required MCP check fails (default: warn only)
  --help     this text

Sets PLAYWRIGHT_BROWSERS_PATH and probes the configured MCP wrappers.
Browser wrappers discover the installed Chromium and use the pinned npm packages.
BrowserStack is reported as blocked when its credential bindings are missing.
EOF
  exit 0
fi

STRICT=0
if [[ "${1:-}" == "--strict" ]]; then
  STRICT=1
elif [[ -n "${1:-}" ]]; then
  echo "Unknown argument: $1 (use --help)" >&2
  exit 2
fi

file_mtime() {
  stat -c %Y "$1" 2>/dev/null || echo 0
}

# Newest mtime among mcp-smoke.mjs and the shell wrappers it exercises.
mcp_smoke_inputs_mtime() {
  local newest=0 mtime p
  for p in \
    "$ROOT/tools/mcp/mcp-smoke.mjs" \
    "$ROOT/tools/mcp/apex-tools-mcp.mjs" \
    "$ROOT/tools/mcp/probe-mcp.py" \
    "$ROOT/tools/mcp/chrome-devtools-mcp.sh" \
    "$ROOT/tools/mcp/playwright-mcp.sh" \
    "$ROOT/tools/mcp/js-debugger-mcp.sh" \
    "$ROOT/tools/mcp/lsp-mcp.mjs" \
    "$ROOT/tools/mcp/browserstack-mcp.sh"; do
    [[ -f "$p" ]] || continue
    mtime=$(file_mtime "$p")
    if (( mtime > newest )); then
      newest=$mtime
    fi
  done
  echo "$newest"
}

# True when a prior smoke result is newer than the smoke script and wrappers.
mcp_smoke_cache_fresh() {
  local stamp="$ROOT/artifacts/logs/mcp-smoke.json"
  [[ -f "$stamp" ]] || return 1
  local cache_mt input_mt
  cache_mt=$(file_mtime "$stamp")
  input_mt=$(mcp_smoke_inputs_mtime)
  (( cache_mt > input_mt ))
}

ensure_playwright_browser_cache_env() {
  local cache=""
  cache="$(node "$ROOT/tools/lib/chromium-path.mjs" --cache-path 2>/dev/null || true)"
  if [[ -z "$cache" ]]; then
    echo "WARN: no writable Playwright browser cache discovered" >&2
    return 0
  fi
  export PLAYWRIGHT_BROWSERS_PATH="$cache"
  echo "PLAYWRIGHT_BROWSERS_PATH=$cache"
}

verify_apex_tools_cli() {
  if ! node "$ROOT/tools/mcp/apex-tools-mcp.mjs" list-tools >/dev/null 2>&1; then
    echo "ERROR: apex-tools list-tools failed" >&2
    return 1
  fi
  if ! APEX_MCP_MOCK=1 node "$ROOT/tools/mcp/apex-tools-mcp.mjs" call apex_status '{}' \
      | node -e "let d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>{const j=JSON.parse(d); process.exit(j.ok?0:1);});"; then
    echo "ERROR: apex_status mock call failed" >&2
    return 1
  fi
  echo "apex-tools CLI: list-tools + apex_status (mock) OK"
  return 0
}

run_mcp_smoke() {
  if [[ "$STRICT" -eq 0 ]] && mcp_smoke_cache_fresh; then
    echo "mcp-smoke: skipped (artifacts/logs/mcp-smoke.json newer than mcp-smoke.mjs and wrappers)"
    return 0
  fi
  # The smoke command writes its own JSON evidence; never redirect console
  # output onto that same file (the open descriptor would corrupt the JSON).
  if node "$ROOT/tools/mcp/mcp-smoke.mjs" >"$ROOT/artifacts/logs/mcp-smoke.log" 2>&1; then
    echo "mcp-smoke: OK (artifacts/logs/mcp-smoke.json)"
    sed -n '/^blocked:/p' "$ROOT/artifacts/logs/mcp-smoke.log"
    return 0
  fi
  echo "ERROR: mcp-smoke failed — see artifacts/logs/mcp-smoke.log" >&2
  tail -20 "$ROOT/artifacts/logs/mcp-smoke.log" >&2 || true
  return 1
}

mkdir -p "$ROOT/artifacts/logs"
ensure_playwright_browser_cache_env

fail=0
verify_apex_tools_cli || fail=1
run_mcp_smoke || fail=1

if [[ "$fail" -ne 0 ]]; then
  if [[ "$STRICT" -eq 1 ]]; then
    exit 1
  fi
  echo "WARN: MCP bootstrap checks failed (--strict would exit 1)" >&2
fi
exit 0