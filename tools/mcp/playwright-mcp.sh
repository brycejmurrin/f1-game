#!/usr/bin/env bash
# @doc Official `@playwright/mcp@0.0.79` wrapper (help/status/run): the `playwright-official` stdio server.
# @skill survey-ui-matrix / css-play / mcp-probe
# playwright-mcp.sh — shell wrapper for official @playwright/mcp.
# MCP-ATTACHED AGAIN since 2026-10-05: .mcp.json / .cursor/mcp.json /
# .codex/config.toml launch `playwright-official` through `run`. The bare
# package failed in the cloud container two ways (measured 2026-10-05): its
# default `chrome` channel wants /opt/google/chrome, and `--browser chromium`
# wants the build its own bundled Playwright pins (chromium-1237), not the one
# installed here (chromium-1194). `run` resolves the installed executable with
# tools/lib/chromium-path.mjs and passes --executable-path, which works. The
# 2026-09 "failed to connect" was --isolated combined with --user-data-dir.
#
# Interactive UI survey (resize / a11y snapshot / evaluate CSS+DOM).
# Not a CI gate. Never run while chrome-devtools MCP or a Playwright *test*
# group is live (AGENTS.md). Park to about:blank before test-bg.
#
# Pin is the network fallback so a fresh machine cannot silently run a
# different MCP release than CI/tests saw (same class as chrome-devtools-mcp.sh).
#
# browser_network_request part=response-body is not gated by a flag or --caps.
# The tool is capability "core" (always listed). The pinned package --help
# lists --caps as vision, pdf, devtools. The README's --caps=network section adds
# offline/mock tools only (browser_network_state_set, browser_route,
# browser_route_list, browser_unroute), not bodies.
# The pin's playwright-core can return only a Page block:
#   renderRequestPart (packages/playwright-core/src/tools/backend/network.ts)
#   adds a Result only when response.text() succeeds for a textual MIME type, or
#   when a non-textual body() is non-empty. A throw is swallowed, so there is no
#   body section.
#   Response._build (packages/playwright-core/src/tools/backend/response.ts)
#   still appends ### Page when the tab header changed. This tool never asks
#   for a snapshot.
#   If Network.getResponseBody returns an empty body while Content-Length is
#   set, InterceptableRequest.createResponseBodyCallback
#   (packages/playwright-core/src/server/chromium/crNetworkManager.ts) refetches
#   only for prefetch or sec-fetch-dest in audio, audioworklet, font, image,
#   manifest, paintworklet, script, serviceworker, sharedworker, style, track,
#   video, worker, xslt. A fetch (dest "empty", as for version.json) gets an
#   empty buffer instead of those bytes.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# Audited live in this repository on 2026-08-18.
MCP_NPM_PACKAGE="@playwright/mcp@0.0.79"
PROFILE="$ROOT/scratch/playwright-mcp"
OUTDIR="$ROOT/artifacts/playwright-mcp"

cmd_help() {
  cat <<EOF
playwright-mcp.sh — official @playwright/mcp (${MCP_NPM_PACKAGE})

Commands:
  help
  status
  run                 # stdio MCP server (.mcp.json → bash tools/mcp/playwright-mcp.sh run)
  play [flags]        # host + open a screen + screenshot (tools/ui/css-play.mjs)
  dom  [flags]        # same, --no-shot: structured DOM JSON only

Pinned: isolated in-memory profile, headless, the repo-discovered Chromium
(tools/lib/chromium-path.mjs --path), shots under artifacts/playwright-mcp. Stdio only — never --port / 0.0.0.0.

MCP tools that matter for UI survey: browser_navigate, browser_resize,
browser_snapshot (DOM/a11y tree), browser_evaluate (CSS / getComputedStyle /
getBoundingClientRect), browser_take_screenshot.

CLI extras for CSS play (not the MCP stdio server): play / dom wrap
tools/ui/css-play.mjs — localhost host, catalog --screen, stylesheet hot-swap
(--css css/menus.css), structured DOM dump (boxes + computed + tokens).
See: node tools/ui/css-play.mjs --help

Loopback only for the game (http://127.0.0.1). github.io is the deploy-research subagent's.
Park about:blank before any Playwright test group.
EOF
}

# Real Chromium for --executable-path. Cloud images often put a shell wrapper
# at PATH's google-chrome that forces --remote-debugging-port / a shared
# user-data-dir and can hang a bare headless launch (measured 2026-11-18:
# /usr/local/bin/google-chrome timed out; /opt/google/chrome/chrome returned).
# Prefer env overrides, then the real binary, then chromium-path — but skip a
# shebang wrapper so status and run agree.
resolve_run_chrome() {
  local candidate
  for candidate in "${CHROMIUM_PATH:-}" "${CHROME:-}" "${PW_CHROMIUM:-}"; do
    if [[ -n "$candidate" && -x "$candidate" ]]; then
      echo "$candidate"; return 0
    fi
  done
  node "$ROOT/tools/lib/chromium-path.mjs" --path --native
}

run_npx_pin() {
  # The cold-download bound lives in npx-pin.sh: it bounds the download only, never the server's life.
  . "$ROOT/tools/mcp/npx-pin.sh"
  exec_npx_pin playwright-mcp "$MCP_NPM_PACKAGE" "$@"
}

cmd_status() {
  echo "Package: ${MCP_NPM_PACKAGE}"
  echo "Profile: ${PROFILE}"
  echo "Out:     ${OUTDIR}"
  local found=""
  found="$(resolve_run_chrome 2>/dev/null || true)"
  echo "Chrome:  ${found:-"(playwright default)"}"
  echo "Bin:     npx ${MCP_NPM_PACKAGE}"
}

cmd_run() {
  mkdir -p "$OUTDIR"
  # Bounded wait for the SessionStart npm install + npx cache note (stderr only).
  . "$ROOT/tools/mcp/mcp-preflight.sh"
  mcp_preflight "${MCP_NPM_PACKAGE%@*}"
  # Isolated (in-memory profile, so two agents never share a locked
  # user-data-dir; --user-data-dir must NOT be combined with it).
  # --no-sandbox: this Cloud image is already a container.
  # --executable-path: the Chromium the repo discovered, because the package's
  # bundled Playwright pins a different build than the one installed here.
  local exe=""
  exe="$(resolve_run_chrome || true)"
  [[ -z "$exe" ]] && echo "playwright-mcp: no repo-discovered Chromium; the package's pinned build may be absent" >&2
  # Opt-ins, read once at server start (measured 2026-10-19,
  # docs/notes/BROWSER-MCP-DEEP-DIVE-2026-10-19.md):
  #   APEX_PW_CDP=http://127.0.0.1:9222  attach to tools/mcp/debug-chrome.mjs's
  #     browser instead of launching one. Its phone-landscape preset supplies the owner’s
  #     iPhone 15 full-screen CSS viewport, native DPR and safe-area insets.
  #   APEX_PW_DEVICE="iPhone 15"  a Playwright device descriptor: hasTouch, UA
  #     and DPR on the context. Without it browser_resize is viewport-only,
  #     page.touchscreen throws ("hasTouch must be enabled") and GLX.isMobile
  #     stays false (the mobile tier is UA-driven).
  # --codegen none: drop the "Ran Playwright code" block every result carries (a TypeScript echo of the
  # call just made; nothing reads it). README of the pinned 0.0.79, "--codegen <lang>"; MCP-REFINE-2026-10-30.
  local extra=(--codegen "${APEX_PW_CODEGEN:-none}")
  [[ -n "${APEX_PW_DEVICE:-}" ]] && extra+=(--device "$APEX_PW_DEVICE")
  # @playwright/mcp writes bare browser_take_screenshot filenames relative to the
  # server process cwd, not --output-dir alone (#13148). Run from OUTDIR so
  # "x.png" lands under artifacts/playwright-mcp.
  cd "$OUTDIR"
  if [[ -n "${APEX_PW_CDP:-}" ]]; then
    run_npx_pin \
      --cdp-endpoint "$APEX_PW_CDP" \
      --output-dir "$OUTDIR" \
      "${extra[@]}" "$@"
  fi
  # Reuse the exact cached pin without registry freshness checks. Unlike
  # --offline, --prefer-offline still downloads missing packages on cold starts.
  # https://docs.npmjs.com/cli/v11/using-npm/config#prefer-offline
  run_npx_pin \
    --isolated \
    --headless \
    --browser chromium \
    ${exe:+--executable-path "$exe"} \
    --no-sandbox \
    --output-dir "$OUTDIR" \
    "${extra[@]}" "$@"
}

cmd_play() {
  exec node "$ROOT/tools/ui/css-play.mjs" "$@"
}

cmd_dom() {
  exec node "$ROOT/tools/ui/css-play.mjs" --no-shot "$@"
}

cmd="${1:-help}"
shift || true
case "$cmd" in
  help|--help|-h) cmd_help ;;
  status) cmd_status ;;
  run) cmd_run "$@" ;;
  play) cmd_play "$@" ;;
  dom) cmd_dom "$@" ;;
  *)
    echo "unknown command: $cmd" >&2
    cmd_help
    exit 2
    ;;
esac
