#!/usr/bin/env bash
# @doc Wrapper for the local `scratch/chrome-devtools-mcp` clone: `clone`/`build`/`run`/`verify`/`status`/`help`.
# @skill mcp-probe
# Chrome DevTools MCP — local clone at scratch/chrome-devtools-mcp (gitignored).
# Cursor: .mcp.json invokes this script with "run" (stdio MCP).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REPO="$ROOT/scratch/chrome-devtools-mcp"
BIN="$REPO/build/src/bin/chrome-devtools-mcp.js"
REPO_URL="https://github.com/ChromeDevTools/chrome-devtools-mcp.git"
# Audited live in this repository on 2026-08-17 (1.7.0) and re-audited
# 2026-10-21 (1.11.0). Pin the network fallback so a fresh machine cannot
# silently run a different MCP release than CI/tests saw. The 1.7.0 pin needed
# the apex-dialog-close-v1 runtime patch; both of its fixes are upstream in
# 1.11.0 (dialog-blocked input actions since 1.10.0, close_page snapshot
# refresh), so this pin runs unpatched and the runtime gate in
# chrome-devtools-runtime.mjs fails closed on any unaudited version.
MCP_NPM_PACKAGE="chrome-devtools-mcp@1.11.0"
MCP_PIN_VERSION="${MCP_NPM_PACKAGE#*@}"
# Upstream tags releases `chrome-devtools-mcp-v<ver>` (release-please monorepo
# form; `git ls-remote --tags` 2026-12-04 lists chrome-devtools-mcp-v1.11.0 and
# no v1.11.0, #8677). Try that first, then the bare `v<ver>` form in case
# upstream ever switches back.
MCP_PIN_TAGS=("chrome-devtools-mcp-v${MCP_PIN_VERSION}" "v${MCP_PIN_VERSION}")
MCP_PIN_TAG="${MCP_PIN_TAGS[0]}"
PATCHER="$ROOT/tools/mcp/chrome-devtools-runtime.mjs"
PATCH_CACHE_ROOT="${APEX_CHROME_MCP_CACHE_ROOT:-$ROOT/scratch/chrome-devtools-runtime}"

# Probe for a Chromium binary. Prints the path and returns 0, or returns 1
# with no stdout. status/help MUST call this rather than detect_chrome — the
# latter exits 1, which made `status` unusable on a Mac without /opt/pw-browsers.
# Prefer a real binary over PATH shell wrappers (Cloud's
# /usr/local/bin/google-chrome forces a shared profile + debugging port and
# can hang a bare headless launch; measured 2026-11-18).
find_chrome() {
  local candidate
  for candidate in "${CHROMIUM_PATH:-}" "${CHROME:-}" "${PW_CHROMIUM:-}"; do
    if [[ -n "$candidate" && -x "$candidate" ]]; then
      echo "$candidate"; return 0
    fi
  done
  node "$ROOT/tools/lib/chromium-path.mjs" --path --native
}

detect_chrome() {
  local found
  found="$(find_chrome)" && { echo "$found"; return 0; }
  echo "No Chromium found. Run: npx playwright install chromium" >&2
  exit 1
}

# run only: a session's MCP servers start while SessionStart may still be
# installing Chromium, and detect_chrome's `exit 1` killed the server for the
# whole session. The default wait is 0: a 10s sleep sat on Cursor's "loading"
# state, and playwright-mcp.sh already warns once and continues. Set
# APEX_CHROME_WAIT_S to retry. Either way, run starts without --executablePath
# when nothing is found and the browser tools report the gap.
wait_chrome() {
  local found i wait_s="${APEX_CHROME_WAIT_S:-0}"
  for ((i = 0; i <= wait_s; i++)); do
    found="$(find_chrome 2>/dev/null)" && [[ -n "$found" ]] && { echo "$found"; return 0; }
    if ((i < wait_s)); then sleep 1; fi
  done
  echo "No Chromium found after ${wait_s}s; starting without --executablePath. Run: npx playwright install chromium" >&2
  return 0
}

# SwiftShader WebGPU pins are OPT-IN (APEX_CDT_WEBGPU=1), not the default.
# Measured 2026-12-17 on this container (Chrome 153, Suzuka, 852x393):
#   pins on  — requestAdapter() returns google/swiftshader, the game boots TLX
#              WebGPU, #game-soft stays pixel-mean 0, awaitSoftPresent times out,
#              and take_screenshot is a black 3D scene (HUD still draws).
#   pins off — the playwright-official launch: "No available adapters",
#              gfxBound webgl2, awaitPresent blits the circuit onto #game-soft.
# A WGX/TLX-WebGPU probe still wants the pins (adapter, not pixels). mcp-cli
# `probe --backend webgpu` and `--tlx-webgpu` set APEX_CDT_WEBGPU=1.
# navigator.gpu needs a SECURE CONTEXT: undefined on about:blank either way.
# Probe http://127.0.0.1 first. That is not a flag problem.
build_mcp_args() {
  local chrome="$1"
  # Opt-in: attach to tools/mcp/debug-chrome.mjs's browser (one browser shared
  # with js-debugger / browser-use) instead of launching an isolated one. The
  # attached browser already carries the WebGPU/SwiftShader flags.
  if [[ -n "${APEX_CDT_BROWSER_URL:-}" ]]; then
    MCP_ARGS=(--browserUrl "$APEX_CDT_BROWSER_URL" --memoryDebugging --no-usage-statistics)
    return 0
  fi
  # This launch flag controls CSS dimensions only. Attach to debug-chrome for native-DPR phone captures.
  local viewport
  viewport="$(node -p 'const {width,height}=require(process.argv[1]).windows.standalone; width+"x"+height' "$ROOT/tests/data/phone-windows.json")"
  MCP_ARGS=(
    --headless
    --isolated
    ${chrome:+--executablePath "$chrome"}
    --memoryDebugging
    --viewport "$viewport"
    # Container floor even if webgpu-chrome-args.cjs is missing: without these,
    # headless Chrome in a Cloud VM can refuse to start or OOM /dev/shm.
    --chromeArg=--no-sandbox
    --chromeArg=--disable-dev-shm-usage
  )
  # WebGPU pins match tools/lib/webgpu-chrome-args.cjs when APEX_CDT_WEBGPU=1.
  # A file, not a process substitution. This container has no /dev/fd, and
  # bash reports that as "line 48: /dev/fd/63: No such file" before the server
  # can start.
  # Global, not local: under set -e a failing node exits the script from here, and the
  # EXIT trap (which runs after this function's locals are gone) must still name the file.
  if [[ "${APEX_CDT_WEBGPU:-}" == "1" ]]; then
    _APEX_WGPU_FILE="$(mktemp)"
    trap 'rm -f "${_APEX_WGPU_FILE:-}"' EXIT
    node "$ROOT/tools/lib/webgpu-chrome-args.cjs" mcp > "$_APEX_WGPU_FILE"
    while IFS= read -r _wgpu_flag; do
      # Skip duplicates of the container floor already on MCP_ARGS.
      [[ -z "$_wgpu_flag" || "$_wgpu_flag" == "--no-sandbox" ]] && continue
      MCP_ARGS+=("--chromeArg=${_wgpu_flag}")
    done < "$_APEX_WGPU_FILE"
    rm -f "$_APEX_WGPU_FILE"
    trap - EXIT
  fi
  # Extra per-run flags without editing this file: APEX_CHROME_ARGS="--foo --bar".
  # Lavapipe WebGPU (three.js e2e): APEX_CHROME_ARGS="--enable-unsafe-webgpu
  #   --enable-features=Vulkan,DefaultANGLEVulkan,VulkanFromANGLE --use-angle=vulkan
  #   --use-vulkan=native --disable-vulkan-surface" VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.json
  #   xvfb-run -a python3 tools/mcp/probe-mcp.py call chrome_navigate_page ...
  if [[ -n "${APEX_CHROME_ARGS:-}" ]]; then
    for _arg in ${APEX_CHROME_ARGS}; do MCP_ARGS+=("--chromeArg=${_arg}"); done
  fi
  # Usage stats spawn a detached telemetry watchdog before tools/list (ClearcutLogger
  # → WatchdogClient, detached + unref). Opt out before the server constructs.
  MCP_ARGS+=(--no-usage-statistics)
}

# package.json is read once per process. local_ok used to exec `node "$BIN" --help`
# (measured ~800 ms) and run_mcp called local_pinned_ok three times.
clone_version() {
  if [[ -n "${_CLONE_VERSION_READ:-}" ]]; then
    printf '%s' "$_CLONE_VERSION"
    return 0
  fi
  _CLONE_VERSION_READ=1
  _CLONE_VERSION=""
  if [[ -f "$REPO/package.json" ]]; then
    _CLONE_VERSION="$(node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).version || '')" \
      "$REPO/package.json" 2>/dev/null || true)"
  fi
  printf '%s' "$_CLONE_VERSION"
}

# File plus a readable package version. Does not execute the bin.
# clone_version runs in this shell: a $(...) call would cache the read in a
# subshell and every later check would parse package.json again.
local_ok() {
  [[ -f "$BIN" ]] || return 1
  clone_version >/dev/null
  [[ -n "$_CLONE_VERSION" ]]
}

# The runtime gate is audited per version: the archived 1.7.0 pin is patched
# (apex-dialog-close-v1, SHA256-guarded), MCP_PIN_VERSION passes through
# unpatched, and any other version fails closed — so local_ok alone is never
# enough; the clone must match the pin exactly.
local_pinned_ok() {
  local_ok || return 1
  [[ "$_CLONE_VERSION" == "$MCP_PIN_VERSION" ]]
}

run_mcp() {
  local chrome
  chrome="$(wait_chrome)"
  local pinned=0
  # Bounded wait for the SessionStart npm install (stderr only; stdout is JSON-RPC).
  . "$ROOT/tools/mcp/mcp-preflight.sh"
  # One pin check. local_ok reads package.json once; repeating it re-exec'd the bin.
  if local_pinned_ok; then pinned=1; fi
  if (( pinned )); then mcp_preflight; else mcp_preflight "${MCP_NPM_PACKAGE%@*}"; fi
  build_mcp_args "$chrome"
  local source_root runtime_bin npx_bin
  if (( pinned )); then
    source_root="$REPO"
  elif local_ok; then
    echo "chrome-devtools-mcp: scratch clone is ${_CLONE_VERSION} (need $MCP_PIN_VERSION) — using $MCP_NPM_PACKAGE" >&2
  fi
  if (( ! pinned )); then
  # The npm package is the normal path on a fresh container (the clone is an
  # opt-in for hacking on the server itself), so say so only when asked:
  # two stderr lines on every session start is noise, not a warning.
  [[ -n "${APEX_MCP_VERBOSE:-}" ]] && echo "No local clone ($0 clone && $0 build) — running npx $MCP_NPM_PACKAGE" >&2
    # `npm exec --package` resolves the exact audited release. We launch the
    # materialized copy directly so signals/exit status flow through this exec.
    # Skip freshness checks for a cached exact pin; cold caches may still fetch.
    # https://docs.npmjs.com/cli/v11/using-npm/config#prefer-offline
    # Cold downloads at session start are what make Cursor's tools/list time out
    # (host stderr 2026-11-18). Bound them so we exit clearly instead of hanging.
    # Warm cache (#13910): npx-pin.sh's npx_pin_bin finds the cached dir whose package.json is exactly the pin,
    # as a real path, in bash alone; `npm exec … command -v` cost ~260 ms and the realpath node call ~25 ms on
    # every session start. A miss, a version mismatch or no usable bin takes the npm exec path below.
    . "$ROOT/tools/mcp/npx-pin.sh"
    npx_bin="$(npx_pin_bin "$MCP_NPM_PACKAGE")"
    if [[ -z "$npx_bin" ]]; then
      local timeout_s="${APEX_MCP_NPX_TIMEOUT_S:-45}"
      local npm_cmd=(npm exec --yes --prefer-offline --package="$MCP_NPM_PACKAGE" -- bash -c 'command -v chrome-devtools-mcp')
      if ! compgen -G "${npm_config_cache:-$HOME/.npm}/_npx/*/node_modules/${MCP_NPM_PACKAGE%@*}" >/dev/null 2>&1 \
        && [[ "$timeout_s" != "0" ]] && command -v timeout >/dev/null 2>&1; then
        echo "chrome-devtools-mcp: $MCP_NPM_PACKAGE not in npx cache; resolve bounded to ${timeout_s}s" >&2
        npx_bin="$(timeout "$timeout_s" "${npm_cmd[@]}" || true)"
      else
        npx_bin="$("${npm_cmd[@]}")"
      fi
      [[ -n "$npx_bin" ]] || { echo "Could not resolve pinned $MCP_NPM_PACKAGE (credentials? network? cold cache timeout ${timeout_s}s)" >&2; exit 1; }
      npx_bin="$(node -e 'process.stdout.write(require("fs").realpathSync(process.argv[1]))' "$npx_bin")"
    fi
    source_root="$(cd "$(dirname "$npx_bin")/../../.." && pwd)"
  fi
  # Both the optional clone and pinned npm fallback take the same gated path;
  # an incompatible clone fails closed instead of silently bypassing the gate.
  runtime_bin="$(node "$PATCHER" --source-root "$source_root" --cache-root "$PATCH_CACHE_ROOT")"
  mkdir -p "$ROOT/artifacts/chrome-devtools-mcp"
  exec node "$runtime_bin" "${MCP_ARGS[@]}" \
    --workspace "$ROOT/artifacts/chrome-devtools-mcp" \
    --workspace "${TMPDIR:-/tmp}" \
    "$@"
}

cmd_build() {
  if [[ ! -d "$REPO/.git" ]]; then
    echo "Clone first: $0 clone" >&2; exit 1
  fi
  cd "$REPO"
  echo "Installing npm deps (ignore prepare hook — run manually)…"
  npm ci --ignore-scripts
  # Shallow, NON-recursive: prepare.ts only needs devtools-frontend/mcp/mcp.ts.
  # --recursive pulls Chromium nested deps (llvm-project etc.) and can hang for
  # hours on googlesource — never what we want for the MCP binary.
  echo "Syncing devtools-frontend submodule (shallow, no nested deps)…"
  git submodule update --init --depth 1
  echo "Running prepare…"
  npx --yes tsx scripts/prepare.ts
  echo "Compiling…"
  npx --yes tsc
  npx --yes tsx scripts/post-build.ts
  chmod +x build/src/bin/chrome-devtools-mcp.js 2>/dev/null || true
  if local_ok; then
    echo "Built OK: $BIN"
    node "$BIN" --help >/dev/null && echo "Bin help OK"
    node "$BIN" --version 2>/dev/null || true
  else
    echo "Build finished but bin not runnable" >&2; exit 1
  fi
}

# checkout_pin_tag <git dir>: fetch and check out the first MCP_PIN_TAGS entry
# origin has; prints the tag it used. Returns 1 (with a stderr line naming every
# tag tried) when none exists, so a wrong derivation fails loudly, not silently.
checkout_pin_tag() {
  local dir="$1" tag
  for tag in "${MCP_PIN_TAGS[@]}"; do
    if git -C "$dir" fetch --depth 1 origin "refs/tags/${tag}:refs/tags/${tag}" >/dev/null 2>&1 \
      && git -C "$dir" checkout -q -f "refs/tags/${tag}" >/dev/null 2>&1; then
      echo "$tag"; return 0
    fi
  done
  echo "chrome-devtools-mcp: origin has none of: ${MCP_PIN_TAGS[*]}" >&2
  return 1
}

cmd_clone() {
  local tag
  if [[ -d "$REPO/.git" ]]; then
    echo "Already cloned: $REPO (pin ${MCP_PIN_TAGS[*]})"
    tag="$(checkout_pin_tag "$REPO")" || {
      echo "WARN: could not checkout the $MCP_PIN_VERSION tag — re-cloning" >&2
      rm -rf "$REPO"
    }
  fi
  if [[ ! -d "$REPO/.git" ]]; then
    mkdir -p "$(dirname "$REPO")"
    rm -rf "$REPO"
    # Tags are not branches on chrome-devtools-mcp; shallow --branch often 404s.
    git clone --depth 1 "$REPO_URL" "$REPO"
    tag="$(checkout_pin_tag "$REPO")" || exit 1
  fi
  echo "Checked out $tag"
  cmd_build
}

cmd_status() {
  echo "Repo:  $REPO"
  if [[ -d "$REPO/.git" ]]; then
    echo "Commit: $(git -C "$REPO" log -1 --oneline 2>/dev/null || echo '?')"
  else
    echo "Commit: (not cloned — run: $0 clone)"
  fi
  echo "Bin:   $BIN"
  if local_pinned_ok; then echo "Bin:   OK (local clone $MCP_PIN_VERSION)"; elif local_ok; then
    echo "Bin:   present but ${_CLONE_VERSION} (need $MCP_PIN_VERSION — run: $0 clone or rm -rf scratch/chrome-devtools-mcp)"
  else
    echo "Bin:   missing — run: $0 clone"
  fi
  local chrome
  chrome="$(find_chrome || true)"
  echo "Chrome: ${chrome:-"(not found)"}"
  echo "Runtime gate: $MCP_NPM_PACKAGE audited unpatched (archived 1.7.0 keeps apex-dialog-close-v1; unaudited versions fail closed)"
  echo "MCP config: $ROOT/.mcp.json → $0 run"
}

# with_timeout <secs> <cmd...> — GNU `timeout`, brew `gtimeout`, else a pure-bash
# watchdog (background the command, sleep, kill it if still alive; exit 124
# like coreutils does).
with_timeout() {
  local secs="$1"; shift
  if command -v timeout >/dev/null 2>&1; then timeout "$secs" "$@"; return $?; fi
  if command -v gtimeout >/dev/null 2>&1; then gtimeout "$secs" "$@"; return $?; fi
  "$@" & local pid=$!
  ( sleep "$secs"; kill -0 "$pid" 2>/dev/null && kill -TERM "$pid" 2>/dev/null ) & local wd=$!
  wait "$pid"; local rc=$?
  kill "$wd" 2>/dev/null; wait "$wd" 2>/dev/null
  if [[ $rc -eq 143 ]]; then return 124; fi
  return $rc
}

cmd_verify() {
  local chrome
  chrome="$(detect_chrome)"
  build_mcp_args "$chrome"
  cmd_status
  echo "---"
  "$chrome" --version 2>&1 | head -1
  local init='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"verify","version":"1"}}}'
  local tools='{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
  local out backend="npx"
  if local_ok; then backend="local"; fi
  # `timeout` is GNU coreutils — absent on a stock Mac (brew's is `gtimeout`).
  # Prefer whichever exists; otherwise a bash watchdog kills the probe's process
  # group after the same 45 s so a hung MCP cannot hang `verify`.
  out="$( (echo "$init"; sleep 3; echo "$tools") | with_timeout 45 bash -c 'exec "$0" run' "$0" 2>/dev/null | tail -1 )"
  local count
  count="$(python3 -c "import json,sys; d=json.loads(sys.argv[1]); print(len(d.get('result',{}).get('tools',[])))" "$out" 2>/dev/null || echo 0)"
  echo "Backend: $backend"
  echo "MCP tools: $count"
  [[ "$count" -gt 0 ]] && echo "OK" || { echo "FAIL"; exit 1; }
}

case "${1:-run}" in
  run) shift || true; run_mcp "$@" ;;
  verify) cmd_verify ;;
  status) cmd_status ;;
  chrome-path) detect_chrome ;;
  clone) cmd_clone ;;
  build) cmd_build ;;
  # Offline seams for tests/unit/chrome-devtools-mcp-pin-tag.test.mjs (#8677).
  pin-tags) printf '%s\n' "${MCP_PIN_TAGS[@]}" ;;
  checkout-pin) checkout_pin_tag "${2:?usage: $0 checkout-pin <git dir>}" ;;
  -h|--help|help)
    cat <<EOF
Chrome DevTools MCP — local clone helper (working-tree browser probe)

  $0 clone     Clone $REPO_URL → scratch/chrome-devtools-mcp and build
  $0 build     Rebuild existing clone
  $0 run       Start MCP server on stdio (used by .mcp.json)
  $0 verify    Check Chromium + list tools
  $0 status    Show paths and clone state
  $0 chrome-path

For the deployed site use the deploy-research subagent (host fetch / WebFetch),
not this browser — github.io is blocked from this container's Chromium.

Default launch omits SwiftShader WebGPU pins so a race screenshot paints (GLX).
APEX_CDT_WEBGPU=1 adds tools/lib/webgpu-chrome-args.cjs (adapter probes, not pixels).

Falls back to pinned npx $MCP_NPM_PACKAGE when the local clone is missing.
Both backends run through the version gate in tools/mcp/chrome-devtools-runtime.mjs:
the archived 1.7.0 pin is copied into scratch/chrome-devtools-runtime and receives
the version/SHA256-guarded #2902 dialog-click and #2903 selected-close fixes;
1.11.0 carries both fixes upstream and runs unpatched; any other version fails closed.
EOF
    ;;
  *)
    echo "Unknown: ${1:-}" >&2
    "$0" help >&2
    exit 1
    ;;
esac
