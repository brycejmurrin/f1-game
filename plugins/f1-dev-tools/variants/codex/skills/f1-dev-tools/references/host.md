## Choose the host and execution route first

Use the existing F1 Cloud MCP 1.19 App connection first. This account package declares no local stdio servers and does not require a desktop process launcher. Retained bridge scripts are optional executor helpers, not startup requirements.

1. Discover actual exposed tools; names can carry the host prefix `mcp__codex_apps__f1_cloud_mcp_1_19_`. Match the suffix and inspect its input schema. A configured server, installed skill or example tool name does not prove attachment.
2. **Working hosted route:** call the exposed `apex_status` before workspace/browser work. Use bounded `apex_help` schema lookups, relevant `apex_catalog` IDs and `apex_doctor` prerequisites as needed. A successful hosted read does not require a local executor, dependency install, local MCP launch or tunnel restart. The status returned by a current call is evidence only for the capability it checked.
3. **Attached executor or local fallback:** read Cloud Environment runtime guidance and check the attached environment before local work. Resolve the intended checkout; `/workspace/f1-game` is the prepared cloud checkout, not a universal path. Verify its identity and read its AGENTS.md before edits. Use one owner's reusable preflight receipt as described in [readiness](readiness.md). Browser localhost refers to the environment hosting that browser, not the user's desktop.
4. Prefer the connected gateway over duplicate MCP/tunnel processes. Use documented checkout CLI fallbacks for a missing capability with an explicit workdir. For stale-session recovery, retain the lifecycle route in [environment.md](environment.md); startup is not an instruction to install dependencies, replace credentials or recreate app/tunnel identities.
5. Browser work belongs to one parent/owner and follows the checkout's occupancy/lock rules. Close/release the owned gateway browser before switching modes; do not give browser startup to parallel children. Save evidence under that checkout's artifacts/ or scratch/.
6. If tools are absent, unauthorized or fail, report the observed missing capability and supported fallback. Installing skills cannot authorize or create a tunnel. A saved package, local readiness, successful hosted calls and rendered behavior are separate checks; package text alone establishes no current Cloud state.

**On an MCP failure, follow [MCP recovery](recovery.md) before retrying, switching routes, or handing back.** Classify the response, preserve the exact error, and run the applicable safe step once. A child hands browser or lifecycle recovery to its parent.

Use the game's existing Apex tools and camera tuner. This plugin supplies a workflow and executable helpers, not a hosted game or a new renderer. The camera/replay helpers remain in [workflows.md](workflows.md). Focused routes are in [UI inspection](ui-inspection.md), [profiling, memory, graphics and debugging](profiling.md), and [garage angles and parts](garage-parts.md). The connected gateway supplies its available tools; the checkout's server declarations are configuration, not evidence of host attachment.

For Cursor Cloud, Grok Cloud, Claude Code Cloud, or a request to sync the
attached App catalog, use [Cloud harness and catalog checks](cloud-harness.md).

## Start

1. For work that needs a checkout, locate the requested `brycejmurrin/f1-game` worktree. Read `AGENTS.md` and the applicable local skill; reuse an unchanged read receipt only for the same resolved worktree, source/revision and range, preserving required instruction reads. Use the relevant routing/boot section of `docs/AGENT-SURFACE.md`; read only the hook section needed from `docs/DEBUG-HOOKS.md`, whose generated index is a lookup resource. For symbol navigation, start with `code-nav`; use bounded definitions/search pages and retrieve omitted saved ranges instead of repeating a whole read. Do not concatenate entire manuals, modules and test files into one response. Check overlapping work before editing game source. Use the existing animation/camera skill for an implementation change.
2. **Local probes only:** have one owner perform the required preflight, keyed by resolved cwd/worktree, checkout HEAD and relevant dirty-source state, dependency fingerprint and non-secret endpoint/service identities. Artifact-only workers reuse the matching parent receipt; invalidate it after a relevant revision/dependency/endpoint change or an observed capability failure. For prepared cloud recovery use [environment.md](environment.md); for a checkout CLI route use its documented `bash tools/env/ensure-mcp-ready.sh` check once, with `--strict` when missing prerequisites must fail. Inspect failures before the documented repair/install path; do not install as routine startup. A receipt cannot attach host MCPs or change trust/global settings. Details: [readiness.md](readiness.md).
3. Use the selected route's status/schema/catalog answers; do not repeat a successful hosted status merely because a local owner starts work. For a local fallback, run from the resolved checkout: `bash tools/mcp/apex-tools-mcp.sh call apex_status '{}'` (and catalog/doctor only when needed). A missing attached MCP is not a reason to rebuild it: preserve the configured server catalog and use documented CLI fallbacks.
Inspect MCP `tools/list` and returned input schemas before newer routes: the package version does not upgrade the checkout. Distinguish attached host tools from CLI fallbacks in evidence.
4. **Rendered workflows only:** the parent/browser owner serves the working checkout at localhost. Use `playwright-official` for navigation, DOM checks and screenshots, or `chrome-devtools` for live console, network, heap and performance inspection. Use one authorized browser route/profile/process at a time; keep an existing managed page when supplied, or use the documented disposable local profile. Read `.claude/skills/mcp-probe/SKILL.md` for live browser work or `playwright-probe` for batch capture. Prefer available browser tools and use the repo harness when absent. If the gateway refuses a browser mode switch after the owned browser closes, follow the browser ownership row in [MCP recovery](recovery.md). Children may inspect source/artifacts without starting another browser. Do not start a browser alongside a running Playwright suite.
5. **Rendered workflows only:** on the actual game page call `__apex.agentHelp()` once and establish page/build identity. Read `scripts/browser.js` from this skill and evaluate its source on that page. Call `F1Dev.diagnose()` first; it records the exact URL, page lifecycle/visibility, service-worker controller, API manifest, build and renderer identity in one read-only document. The helper creates `globalThis.F1Dev`; it does not modify game source. Keep the same page for multi-step probes.
6. Save JSON and screenshots under the checkout's `artifacts/` or `scratch/`. Record commit, renderer, viewport, real versus synthetic replay data, and reduced-motion setting with each run. Do not store credentials or career saves in reports. If a browser MCP is unavailable, use the documented local Playwright/Chrome harness; do not start a duplicate MCP server.

For source-level inspection, use the existing `js-debugger` MCP on the parent's
same authorized local Chrome page, following `docs/research/AGENT-JS-DEBUGGER-MCP.md`.
The shell fallback is its persistent `js-debugger-mcp.sh serve-http` daemon with
separate `call debugger_*` clients. Do not launch another browser. Read the fresh
pause token after each step, resume before dependent browser actions, and detach
when finished. This route inspects JavaScript; it is not GPU profiling.

To find where a symbol is defined or used, ask the `apex-lsp` MCP (`lsp_definition`,
`lsp_references`, `lsp_callers`, `lsp_outline` with `Name` or `Head.member`) before
grepping. The shell fallback for symbol lookup is
`tools/mcp/lsp-mcp.sh def|refs|callers|outline <name>`.
After an edit, pass a JavaScript file to `lsp_diagnostics` or
`tools/mcp/lsp-mcp.sh diag <file.js>`.
