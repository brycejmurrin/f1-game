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

npx_pin_cached() {
  compgen -G "${npm_config_cache:-$HOME/.npm}/_npx/*/node_modules/${1%@*}" >/dev/null 2>&1
}

exec_npx_pin() {
  local label="$1" pkg="$2"
  shift 2
  local timeout_s="${APEX_MCP_NPX_TIMEOUT_S:-45}"
  if ! npx_pin_cached "$pkg" && [[ "$timeout_s" != "0" ]] && command -v timeout >/dev/null 2>&1; then
    echo "$label: $pkg not in npx cache; download bounded to ${timeout_s}s (APEX_MCP_NPX_TIMEOUT_S)" >&2
    if ! timeout "$timeout_s" npx --yes --prefer-offline --package="$pkg" -- true >&2; then
      echo "$label: $pkg did not download within ${timeout_s}s (network? APEX_MCP_NPX_TIMEOUT_S=0 lifts the bound)" >&2
      exit 124
    fi
  fi
  exec npx --yes --prefer-offline "$pkg" "$@"
}
