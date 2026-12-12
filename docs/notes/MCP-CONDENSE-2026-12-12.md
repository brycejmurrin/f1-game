# MCP condense — combine, parameterize, describe on demand (2026-12-12)

Summary: the five project MCP servers list 150 tools worth 43k tokens of schema; this note measures who pays what and ranks the merges, gateway cuts and describe-on-demand moves that shrink it.

Kind: plan · Re-measure-by: 2027-01-12

Bryce, 2026-12-12 04:16Z: "Our mcp tools take up a ton of context per agent, can we launch a fable session using
opus subagents to look at the apex tools apex lsp js debugger chromium and playwright mcp servers and consider how we
can combine and condense tools and add more parameterization? Use web research for the discover describe dispatch
pattern". A design study: no tool code changed here. Tree `096c681b`; tokens are chars / 4 (±25 %, enough to rank).
Builds on [MCP-SINGLE-TOOL-REDESIGN-2026-10-20](MCP-SINGLE-TOOL-REDESIGN-2026-10-20.md) (one-tool servers rejected,
the Codex threshold) and [MCP-CONTEXT-DIET-2026-12-08](MCP-CONTEXT-DIET-2026-12-08.md) (startup context by source).

## 1. Measured: what each server costs

`node tools/mcp/mcp-listing-cost.mjs --json` on each `.mcp.json` server over stdio, no browser attached.

| Server | Tools | Full schema chars | ≈ tokens | of which descriptions | inputSchema | outputSchema | Names only | Instructions |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| apex-tools | 39 | 53,269 | 13,317 | 5,604 | 32,145 | 9,025 | 1,248 | 2,520 |
| chrome-devtools | 47 | 51,607 | 12,902 | 6,297 | 37,776 | 0 | 1,869 | 682 |
| js-debugger | 27 | 30,587 | 7,647 | 7,501 | 20,381 | 0 | 980 | 814 |
| playwright-official | 26 | 22,682 | 5,671 | 2,129 | 16,424 | 0 | 1,138 | 665 |
| apex-lsp | 11 | 14,716 | 3,679 | 3,120 | 9,998 | 0 | 325 | 727 |
| **Total** | **150** | **172,861** | **43,215** | 24,651 | 116,724 | 9,025 | 5,560 | 5,408 |

Three prices, by client:

| Who | Pays at start | Pays per tool used |
|---|---:|---|
| Claude Code main session and its subagents (tool search on) | names + instructions: 10,968 chars ≈ **2,740 tok** | the tool's full schema through ToolSearch (median 1.0k chars, largest 3.3k) |
| A full-schema client: Claude Code with `ENABLE_TOOL_SEARCH=false` or behind a gateway, the chat gateway, Codex under 100 MCP tools | **43.2k tok** | nothing more |
| Codex at 100+ MCP tools, Cursor (dynamic context discovery) | names, roughly the first row | the tool's schema on demand |

The gateway (`tools/mcp/output-level-mcp.mjs`) wraps all five servers, and its own additions are a measurable share:

| Gateway addition | Count | Chars | ≈ tokens | Paid by |
|---|---:|---:|---:|---|
| `outputLevel` property on every tool | 150 | 14,440 | 3,610 | full-schema clients; ~96 chars on every ToolSearch load |
| `output_read`, the same tool once per server | 5 | 8,055 | 2,014 | full-schema clients; 5 name lines for deferring clients |
| the "Output gateway: …" instruction sentence, once per server | 5 | 1,920 | 480 | **every session of every client** |
| `release_browser` (chrome-devtools, playwright-official) | 2 | 1,206 | 302 | full-schema clients |

Repeated property blocks inside a server (the same JSON pasted into many tools): chrome-devtools `pageId` ×30
(2,318), `filePath` ×19 (2,247), `maxNameLength` ×12 (1,812), `pageSize`/`pageIdx` ×11 (2,980); apex-tools `track`
×15 (1,046), `dryRun` ×36 (1,044); playwright `target` ×8, `filename` ×7, `element` ×7 (2,960); apex-lsp
`file`/`symbol`/`offset`/`format`/`limit` (3,978 of its 9,998).

### Who loads which server

| Loader | apex-tools | apex-lsp | js-debugger | chrome-devtools | playwright-official |
|---|---|---|---|---|---|
| Claude Code main session (`.mcp.json`, `enabledMcpjsonServers`) | deferred | deferred | deferred | deferred | deferred |
| Cursor (`.cursor/mcp.json`), Codex (`.codex/config.toml`) | all five | all five | all five | all five | all five |
| Cards `code-hunter`, `finding-verifier`, `pr-reviewer`, `Explore` | — | 7 named tools | — | — | — |
| Card `gardener` | — | 8 | — | — | — |
| Card `physics-contract-auditor` | — | 3 | — | — | — |
| Card `worker` | — | `mcp__apex-lsp__*` | — | — | — |
| Cards `ci-red-triage`, `deploy-research`, `prior-art-scout`, `surface-reviewer`, `track-surveyor`, `verify-agent`, `session-reader` | — | — | — | — | — |

No card grants a browser server (AGENTS.md rule 10). Usage, from the 12-08 sample of nine sessions: 5 project-server
calls, all apex-lsp; the four other servers 0.
