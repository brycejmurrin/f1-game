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

The first line names the one current hosted connector and compares the SHA it
serves with this checkout:
  connector: <name> servingSha=<sha|unknown> HEAD=<sha|unknown> (<match|STALE|unknown>)
servingSha comes from APEX_SERVING_SHA, else server.checkout in a saved
apex_status (APEX_STATUS_FILE, default scratch/status.json). Every other
connector is retired (docs/AGENT-SURFACE.md §Hosted post-deploy readiness).

Sets PLAYWRIGHT_BROWSERS_PATH and probes the configured MCP wrappers.
Browser wrappers discover the installed Chromium and use the pinned npm packages.
BrowserStack is reported as blocked when its credential bindings are missing.
With --strict, a failure only the user can fix (a missing secret, or a Codex
environment version that is not the latest published) ends with one
  USER ACTION: <step>
line (docs/AGENT-SURFACE.md §Codex cloud: user-only actions).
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

# The one hosted App every agent attaches; no version in the name (#12864).
APEX_CONNECTOR_NAME="${APEX_CONNECTOR_NAME:-F1 Cloud MCP}"

# servingSha: an explicit override, else server.checkout of a saved apex_status.
serving_sha() {
  if [[ -n "${APEX_SERVING_SHA:-}" ]]; then
    echo "$APEX_SERVING_SHA"
    return 0
  fi
  local file="${APEX_STATUS_FILE:-$ROOT/scratch/status.json}"
  [[ -f "$file" ]] || { echo unknown; return 0; }
  node -e 'try{const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const c=(j.server||{}).checkout;console.log(typeof c==="string"&&/^[0-9a-f]{7,40}$/.test(c)?c:"unknown")}catch{console.log("unknown")}' "$file" 2>/dev/null || echo unknown
}

# First output line: which connector is current, and whether it serves this checkout.
connector_line() {
  local serving head verdict=unknown
  serving="$(serving_sha)"
  head="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
  if [[ "$serving" != unknown && "$head" != unknown ]]; then
    if [[ "$head" == "$serving"* || "$serving" == "$head"* ]]; then verdict=match; else verdict=STALE; fi
  fi
  echo "connector: $APEX_CONNECTOR_NAME servingSha=$serving HEAD=$head ($verdict)"
}

# Missing secret: a smoke fail: line that names a credential. Prints one step or nothing.
missing_secret_step() {
  local log="$ROOT/artifacts/logs/mcp-smoke.log" re='^fail: .*(credential|secret|_KEY|TOKEN|PASSWORD)' what
  [[ -f "$log" ]] || return 0
  what="$(grep -Ei "$re" "$log" | head -1 | sed 's/^fail: //')"
  [[ -n "$what" ]] || return 0
  echo "add the missing secret as a Codex environment secret, publish the environment, then start a NEW task ($what)"
}

# Unpublished version: saved post-deploy evidence whose running config version is not
# the latest published. Prints one step or nothing.
environment_version_step() {
  local ev="${APEX_POST_DEPLOY_EVIDENCE:-$ROOT/scratch/post-deploy-evidence.json}"
  [[ -f "$ev" ]] || return 0
  node -e 'try{const c=(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).cloud)||{};const a=c.source_config_version_id,b=c.latest_published_config_version_id;if(a!=null&&b!=null&&String(a)!==String(b))console.log(`publish the Codex environment version, then start a NEW task (this task runs ${a}; latest published is ${b})`)}catch{}' "$ev" 2>/dev/null
}

verify_environment_version() {
  [[ -z "$(environment_version_step)" ]] && return 0
  echo "ERROR: the Codex environment version is not the latest published" >&2
  return 1
}

file_mtime() {
  stat -c %Y "$1" 2>/dev/null || echo 0
}

# Newest mtime among mcp-smoke.mjs and the shell wrappers/launch inputs it exercises.
mcp_smoke_inputs_mtime() {
  local newest=0 mtime p
  for p in \
    "$ROOT/.mcp.json" \
    "$ROOT/tools/mcp/mcp-smoke.mjs" \
    "$ROOT/tools/mcp/apex-tools-mcp.mjs" \
    "$ROOT/tools/mcp/apex-tools-mcp.sh" \
    "$ROOT/tools/mcp/apex-tools-mcp.json" \
    "$ROOT/tools/mcp/output-level-mcp.sh" \
    "$ROOT/tools/mcp/output-level-mcp.mjs" \
    "$ROOT/tools/mcp/probe-mcp.py" \
    "$ROOT/tools/mcp/chrome-devtools-mcp.sh" \
    "$ROOT/tools/mcp/playwright-mcp.sh" \
    "$ROOT/tools/mcp/js-debugger-mcp.sh" \
    "$ROOT/tools/mcp/js-debugger-cli.mjs" \
    "$ROOT/tools/mcp/lsp-mcp.sh" \
    "$ROOT/tools/mcp/lsp-mcp.mjs" \
    "$ROOT/tools/mcp/npx-pin.sh" \
    "$ROOT/tools/mcp/mcp-preflight.sh" \
    "$ROOT/tools/mcp/browserstack-mcp.sh"; do
    [[ -f "$p" ]] || continue
    mtime=$(file_mtime "$p")
    if (( mtime > newest )); then
      newest=$mtime
    fi
  done
  echo "$newest"
}

# True when a prior passing smoke result is newer than the smoke script and wrappers.
mcp_smoke_cache_fresh() {
  local stamp="$ROOT/artifacts/logs/mcp-smoke.json"
  [[ -f "$stamp" ]] || return 1
  local cache_mt input_mt
  cache_mt=$(file_mtime "$stamp")
  input_mt=$(mcp_smoke_inputs_mtime)
  (( cache_mt > input_mt )) || return 1
  node -e 'try{const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(j&&j.ok===true?0:1)}catch{process.exit(1)}' "$stamp" 2>/dev/null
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

connector_line
mkdir -p "$ROOT/artifacts/logs"
ensure_playwright_browser_cache_env

fail=0
verify_apex_tools_cli || fail=1
run_mcp_smoke || fail=1
verify_environment_version || fail=1

if [[ "$fail" -ne 0 ]]; then
  if [[ "$STRICT" -eq 1 ]]; then
    # One line, last: the step only the user can take (secret first, then version).
    step="$(missing_secret_step)"
    [[ -n "$step" ]] || step="$(environment_version_step)"
    [[ -n "$step" ]] && echo "USER ACTION: $step"
    exit 1
  fi
  echo "WARN: MCP bootstrap checks failed (--strict would exit 1)" >&2
fi
exit 0