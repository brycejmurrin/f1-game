#!/usr/bin/env bash
# @doc Sourced by the npx MCP launchers: exec a pinned package as the stdio server, bounding only a cold download.
# @skill mcp-probe
# npx-pin.sh — source this, then `exec_npx_pin <label> <package@version> [server args...]`.
#
# A cold npx cache at session start once made a client's tools/list time out (host stderr 2026-11-18), so the
# download is bounded by APEX_MCP_NPX_TIMEOUT_S (default 45; 0 = unbounded). Only the DOWNLOAD: the cache is
# warmed by a no-op under `timeout`, then the server is exec'd with no bound. The old form,
# `exec timeout 45 npx <pkg>`, bounded the server's whole life: measured 2026-12-07, it answered initialize at
# 1.8 s and died at the bound with exit 124 — the "Connection closed" a fresh session's first browser_* call saw.
# stdout stays clean for JSON-RPC: every line of ours, and the warm-up's own output, goes to stderr.

# A warm start skips npx itself (#13910): npx spends ~550-650 ms resolving a pin that is already on disk. Print
# the cached package's bin path when a cached dir's package.json carries exactly the pinned version, else nothing
# (a miss, a version mismatch or a bin we cannot pick all fall back to npx). The bin is picked as npx picks it: the
# only entry, else the one named like the unscoped package. Pure bash + awk: no node, no npm.
npx_pin_bin() {
  local pkg="$1" name="${1%@*}" want="${1##*@}" dir pj ver rel
  [[ "$pkg" == *@* && "$want" != "$pkg" && -n "$want" ]] || return 0
  for dir in "${npm_config_cache:-$HOME/.npm}"/_npx/*/node_modules/"$name"; do
    pj="$dir/package.json"
    [[ -f "$pj" ]] || continue
    ver="$(awk -F'"' '/^[[:space:]]*"version"[[:space:]]*:/ { print $4; exit }' "$pj")"
    [[ "$ver" == "$want" ]] || continue
    rel="$(awk -v unscoped="${name##*/}" -F'"' '
      /^[[:space:]]*"bin"[[:space:]]*:[[:space:]]*"/ { print $4; exit }
      /^[[:space:]]*"bin"[[:space:]]*:[[:space:]]*\{/ { inbin = 1; next }
      inbin && /^[[:space:]]*}/ { if (n == 1) print only; else if (named != "") print named; exit }
      inbin && NF >= 4 { n++; only = $4; if ($2 == unscoped) named = $4 }
    ' "$pj")"
    [[ -n "$rel" && -f "$dir/$rel" ]] && { echo "$dir/${rel#./}"; return 0; }
  done
}

exec_npx_pin() {
  local label="$1" pkg="$2"
  shift 2
  local timeout_s="${APEX_MCP_NPX_TIMEOUT_S:-45}"
  # An empty bin is a cold cache or a copy at another version (#16086): both may download, so both are bounded.
  local bin=""
  bin="$(npx_pin_bin "$pkg")"
  if [[ -z "$bin" ]] && [[ "$timeout_s" != "0" ]] && command -v timeout >/dev/null 2>&1; then
    echo "$label: $pkg not in npx cache; download bounded to ${timeout_s}s (APEX_MCP_NPX_TIMEOUT_S)" >&2
    if ! timeout "$timeout_s" npx --yes --prefer-offline --package="$pkg" -- true >&2; then
      echo "$label: $pkg did not download within ${timeout_s}s (network? APEX_MCP_NPX_TIMEOUT_S=0 lifts the bound)" >&2
      exit 124
    fi
    bin="$(npx_pin_bin "$pkg")"
  fi
  [[ -n "$bin" ]] && exec node "$bin" "$@"
  exec npx --yes --prefer-offline "$pkg" "$@"
}
