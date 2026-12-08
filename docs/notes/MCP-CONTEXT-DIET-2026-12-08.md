# MCP context diet — startup context by source (2026-12-08)

Summary: a fresh worker starts at ~109k tokens; the six project MCP servers are ~6.8k of it and recent sessions almost never call them, so the cuts below rank what to drop or defer.

Kind: measurement · Re-measure-by: 2027-01-08

Issue #9419 (Bryce 2026-12-08: "consider further consolidating mcp tools to reduce context per session or other
methods"). Tree `c9c7924f`; tokens are chars / 4 (±25 %, enough to rank). Builds on
[BASE-CONTEXT-2026-10-26](BASE-CONTEXT-2026-10-26.md) (98k then) and
[MCP-SINGLE-TOOL-REDESIGN-2026-10-20](MCP-SINGLE-TOOL-REDESIGN-2026-10-20.md) (the method).

## 1. Startup context by source (one fresh Claude Code cloud worker)

Total first turn: **108.9k tokens** (session `…wwoH33HQuSpN5ZNMjb`, CONTINUE PR 9411, the one sample read back to its
true first turn; eight other workers read 109.6k–118k at their earliest page read).

| Source | Chars | ≈ tokens | Repo-controlled | How measured |
|---|---:|---:|---|---|
| apex-lsp: `alwaysLoad` full schemas (11 tools) | 14,631 | 3,660 | yes (`.mcp.json`) | `node tools/mcp/mcp-listing-cost.mjs --json` |
| apex-lsp instructions | 664 | 170 | yes | same |
| apex-tools instructions | 3,565 | 890 | yes | same (with the output-gateway sentence) |
| apex-tools deferred names (51) | 1,724 | 430 | yes | same |
| chrome-devtools instructions + 47 names | 619 + 1,869 | 620 | yes | same |
| playwright-official instructions + 26 names | 602 + 1,138 | 435 | yes | same |
| js-debugger instructions + 27 names | 751 + 980 | 435 | yes | same |
| browserstack (~60 names when it connects) | ~2,500 | ~620 | yes | it failed to connect (CONNECTION_CLOSED) in this session and 0 here |
| **Project MCP total** | **~27,000** | **~6,800** | | |
| Project skill listing (41 skills) | 11,148 | 2,790 | yes | sum of `description` + name, `.claude/skills/*/SKILL.md` |
| Project subagent listing (14 cards) | 4,712 | 1,180 | yes | sum of `.claude/agents/*.md` descriptions |
| AGENTS.md + CLAUDE.md | 9,614 | 2,400 | yes | `wc -c` |
| Memory index | 2,713 | 680 | yes | `.claude/memory/MEMORY.md` |
| SessionStart hook output | ~700 | ~175 | yes | this session's two hook lines |
| Account connectors (TinyFish ~60 names, Drive, Docs, Academy, Context7, threejs) and their instructions | ~12,000 | ~3,000 | **no** (Bryce's claude.ai connectors) | this session's deferred list and instruction blocks |
| Harness system prompt, built-in tools, built-in skills | the rest (~90k) | | no | 108.9k minus the rows above |

So the repo controls ~14k tokens of the ~109k; the project MCP servers are about half of that.

## 2. Which MCP tools sessions called

Nine recent sessions (eight workers, one orchestrator; read-only `session-reader` pass over `list_events`,
digested with `tools/ci/session-transcript.mjs`): **41 MCP calls**, of which 34 `claude-code-remote`
(send_message 14, subscribe_pr_activity 6, send_later 5), 2 Context7, and **5 project-server calls**, all apex-lsp in
one js/ worker (`lsp_diagnostics` 3, `lsp_references` 2). **apex-tools, chrome-devtools, playwright-official,
js-debugger and browserstack: 0 calls.** The sample is tooling/docs/CI work, the common case (AGENTS.md rules 5, 10:
no local browser tests, no subagent browsers); a browser worker would show other numbers, so this ranks defaults,
not removals.

## 3. Ranked options (saving per session, every session)

| # | Option | Saving | Capability | Status |
|---|---|---:|---|---|
| 1 | apex-lsp off `alwaysLoad` (deferred like the rest; ToolSearch loads it on the first JS-symbol query) | ~3,600 tok | same tools, one ToolSearch first | **shipped** (decision A, relayed 2026-12-08 17:07Z) |
| 2 | Browser profile: chrome-devtools, playwright-official, js-debugger out of the default `.mcp.json`, in an opt-in profile the browser skills name | ~1,500 tok | removed by default | not taken (decision A keeps the browser servers) |
| 3 | browserstack out of the default `.mcp.json` (fails to connect in cloud; device runs are Bryce-attended) | ~620 tok when it connects, plus a failed start | opt-in: `tools/mcp/browserstack.mcp.json` | **shipped** (decision A); also out of `.cursor/mcp.json`, `.codex/config.toml`, the plugin manifest and the Cursor allowlist (lockstep) |
| 4 | apex-tools instructions rewritten router-first | 3,242 → 2,134 chars, ~280 tok | none | **shipped** (#9419 PR) |
| 5 | apex-tools: 13 tree routes behind `apex_verify` / `apex_evidence` / `apex_harness_*` off `tools/list` | 13 names (~125 tok) in Claude Code; 54,993 → 46,152 B (~2,200 tok) for full-schema hosts (Codex, Cursor, chat gateway) | none: callable by name, through the router, `apex_help` | **shipped**, budget 55,000 → 47,000 |
| 6 | The 7 capture routes behind `apex_capture` off `tools/list` | ~11 kB more for full-schema hosts | none | **blocked**: the browser-guard matcher in `.claude/settings.json` names `apex_shot`, `apex_hud_*` … but not `apex_capture` (PROTECTED: a hook edit is Bryce's) |
| 7 | Skill descriptions trimmed under a lower `skillDescriptionChars` budget | ~500 tok per 2k chars | none | not done here (routing A/B per moved skill; agent-config) |
| 8 | A per-role profile (orchestrator / tooling worker / browser worker) | 1 + 2 + 3 together, ~5.7k tok | removed per role | the general form of 1–3; needs a launcher flag in the dispatch path |

Found on the way: `apex_capture` (a browser router) is not in the `mcp-browser-guard.sh` matcher, so the
subagent-browser ban (rule 10) and the one-browser check do not see a capture made through the router; the server's
own lock still holds. A matcher fix is a PROTECTED `.claude/settings.json` edit (proposal only here).

Decision A (Bryce, relayed on PR #9423, 2026-12-08 ~17:07Z): options 1 and 3. `.claude/settings.json` still names
browserstack (`enabledMcpjsonServers`, the allow list); that entry is inert without a catalog row and its removal
is a PROTECTED settings edit (follow-up issue).

## Re-measure

`node tools/mcp/mcp-listing-cost.mjs --json` for the MCP rows; the skill/agent sums as in the table; the usage tally
with skill `steward`'s `session-reader` route over ~8 recent sessions.
