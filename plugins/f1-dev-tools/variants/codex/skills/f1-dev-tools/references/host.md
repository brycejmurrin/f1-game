## Choose the host and execution route first

Prefer the existing F1 Cloud MCP 1.19 App connection. This account package declares no local stdio servers. Desktop launchers and bridge scripts are optional.

1. Discover exposed tools by suffix (possible prefix `mcp__codex_apps__f1_cloud_mcp_1_19_`). Inspect MCP `tools/list` and input schemas before newer routes. Configuration, examples and installed skills cannot establish attachment or upgrade a checkout.
2. Call hosted `apex_status` before workspace/browser work. Compare the returned SHA to your target even if `stale:false`. Check only relevant `apex_help` schemas, `apex_catalog` IDs and `apex_doctor` prerequisites. Reuse current results within scope. A working hosted read needs no local setup, install or restart.
3. On failure preserve the exact error. On HTTP 429 or a timeout, use `bash tools/mcp/apex-tools-mcp.sh call …` for the rest of the task; no hosted retries. Follow [MCP recovery](recovery.md) once before retry, route change or handback. Children defer browser and lifecycle recovery to the parent. Report missing or unauthorized capabilities and supported fallbacks. For stale sessions follow [environment.md](environment.md). Never duplicate servers/tunnels or replace credentials, App or tunnel identities at startup.
4. Use the game's Apex tools and camera tuner. See [workflows.md](workflows.md) for camera/replay, [UI inspection](ui-inspection.md), [profiling, memory, graphics and debugging](profiling.md), [garage angles and parts](garage-parts.md), or [Cloud harness and catalog checks](cloud-harness.md) for Cursor Cloud, Grok Cloud, Claude Code Cloud and attached App sync.

## Start

### Checkout work

Read Cloud Environment runtime guidance and check the attached executor. Resolve and verify the requested `brycejmurrin/f1-game` worktree (prepared cloud path `/workspace/f1-game`). Read `AGENTS.md` and applicable local skill. Reuse only matching worktree, revision/content and range receipts while preserving required instruction reads. Consult routing/boot in `docs/AGENT-SURFACE.md` and relevant hooks via the generated `docs/DEBUG-HOOKS.md` index. Check overlaps before game edits. Use the animation/camera skill for implementation changes.

For local probes one owner performs [readiness](readiness.md). Artifact-only workers reuse matching cwd/worktree, HEAD and dirty source, dependency and non-secret endpoint/service evidence. Refresh after changes or capability failure. For prepared cloud recovery see [environment.md](environment.md). For checkout CLI run `bash tools/env/ensure-mcp-ready.sh` once (`--strict` to fail on missing prerequisites). Inspect failures before documented repair/install. Receipts grant no attachment or trust changes.

Run local fallback `bash tools/mcp/apex-tools-mcp.sh call apex_status '{}'` in that checkout. Add catalog/doctor only as needed. Starting local work needn't repeat successful hosted status. Preserve server configuration. Report package, local CLI, live hosted and rendered evidence separately. See [readiness.md](readiness.md).

### Rendered work

1. Only the parent/browser owner may launch. Check locks and occupancy. Never run alongside a Playwright suite. Serve the working checkout at localhost on the browser executor. Reuse the managed page or documented disposable local profile, one authorized route/process at a time. Children inspect source or artifacts.
2. Read `.claude/skills/mcp-probe/SKILL.md` for live work or `playwright-probe` for batches. Use `playwright-official` for navigation, DOM and screenshots, `chrome-devtools` for console, network, heap and performance. Fall back to the repo Playwright/Chrome harness. Close/release the owned gateway browser before switching modes. If refused, use the browser row in [MCP recovery](recovery.md).
3. On the game page call `__apex.agentHelp()` once and identify page/build. Read and evaluate `f1-dev-tools/scripts/browser.js` from the skills directory there. It creates `globalThis.F1Dev` without editing game source. Start with `F1Dev.diagnose()` for exact URL, lifecycle/visibility, service-worker controller, API manifest, build and renderer. Stay on that page.
4. Save JSON and screenshots under checkout `artifacts/` or `scratch/`. Record commit, renderer, viewport, real/synthetic replay and reduced motion. Exclude credentials, URL secrets and career saves.

### JavaScript

Use `code-nav` and `apex-lsp` before grep. Query `lsp_definition`, `lsp_references`, `lsp_callers` or `lsp_outline` with `Name` or `Head.member`. Fallback `tools/mcp/lsp-mcp.sh def|refs|callers|outline <name>`. Bound searches and definitions. Retrieve omitted ranges instead of repeating whole manuals or files. After edits pass a JS file to `lsp_diagnostics` or `tools/mcp/lsp-mcp.sh diag <file.js>`.

For source inspection on the parent's same authorized local Chrome page use `js-debugger` per `docs/research/AGENT-JS-DEBUGGER-MCP.md`. Shell fallback uses persistent `js-debugger-mcp.sh serve-http` and separate `call debugger_*` clients. Never launch another browser. Refresh pause token after each step, resume before dependent browser actions and detach when done. GPU profiling is separate.
