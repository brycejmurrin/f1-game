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

Subagents: a card's `tools:` line filters which MCP tools a subagent may load; it does not preload them. All six
apex-lsp cards carry `ToolSearch`, and the 12-10 fleet digests show 2–4 ToolSearch calls before the first lsp call
(medium-high confidence; the Claude Code docs do not state it). So a JS-reading subagent pays per tool it loads:
`code-hunter`'s seven named tools are 10.3k chars (≈ 2.6k tok) if it loads them all, and that is paid again by
every subagent. apex-lsp calls in the digests: `lsp_references` 21, `lsp_callers` 15, `lsp_outline` 6,
`lsp_query_batch` 4, `lsp_definition` 3, `lsp_diagnostics` 3, the other four 0.

**What this means for the ask.** In Claude Code the five servers cost 2.7k tokens at start (2.5 % of a ~109k first
turn), so no redesign there saves more than about 1k per session; the larger Claude Code cost is the per-load
schema in apex-lsp subagents. The 43k figure is what a full-schema client pays. Both are worth cutting, and the
cheapest cuts need no rename.

## 2. Research: discover / describe / dispatch and its relatives

One Opus researcher, web sources read 2026-12-12; a claim it could not read from a primary source is marked
UNVERIFIED.

| Pattern | Who ships it | Shape | Reported saving | Reported cost | Source |
|---|---|---|---|---|---|
| Client-side deferral | Claude Code | names + server instructions at start, `ToolSearch` loads schemas | not quantified | descriptions cut at 4,096 chars upfront, 16,384 deferred | [Claude Code MCP docs](https://code.claude.com/docs/en/mcp) |
| API tool search | Anthropic | `defer_loading: true` + a regex or BM25 search tool | ~77k → ~8.7k tokens; Opus 4.5 accuracy 79.5 → 88.1 % | a search step; advised above 10k tokens or 10+ tools | [Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use) (2025-11-24) |
| Tool use examples | Anthropic | 1–5 examples per tool | complex-parameter accuracy 72 → 90 % | tokens per example | same |
| Code execution with MCP | Anthropic | tools as files plus `search_tools` with a detail level | "150,000 tokens to 2,000" | needs a sandbox | [Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp) (2025-11-04) |
| Code Mode | Cloudflare | two tools: `search(code)`, `execute(code)` | 1.17M → ~1,000 tokens | a V8 sandbox; the search must be maintained | [Code Mode MCP](https://blog.cloudflare.com/code-mode-mcp) (2026-02-20) |
| Search / describe / execute | Speakeasy dynamic toolsets v2 | `search_tools`, `describe_tools`, `execute_tool` | 96 % less input at 40–400 tools | "2-3x more tool calls", about 50 % slower | [Speakeasy](https://www.speakeasy.com/blog/how-we-reduced-token-usage-by-100x-dynamic-toolsets-v2) (2025-11-18) |
| Layered tools | Block (Square MCP) | `get_service_info`, `get_type_info`, `make_api_request` | 200+ endpoints behind 3 tools | none published | [Block engineering](https://engineering.block.xyz/blog/build-mcp-tools-like-ogres-with-layers) (2025-05-09) |
| Dynamic toolsets | GitHub MCP | `list_available_toolsets`, `get_toolset_tools`, `enable_toolset` | none published | needs the client to honour `listChanged` | [github-mcp-server](https://github.com/github/github-mcp-server) |
| Static filters | GitHub MCP | `--toolsets`, `--tools`, `--read-only` | "~60-90% reduction" loading 3–10 tools | manual choice | GitHub changelog 2025-12-10, 2026-01-28 |
| Operation enum | GitHub MCP | `issue_read {method: get, get_comments, …}` | Projects toolset "around 23,000 tokens (50%)" | models confused two comment kinds, so one method was split back out | GitHub changelog 2026-01-28; PR #1211 |
| Names in context, schemas in files | Cursor | a folder per server | 46.9 % fewer tokens on runs that called an MCP tool | "high variance" | [Cursor](https://cursor.com/blog/dynamic-context-discovery) (2026-01-06) |
| Per-server allow and deny lists | Codex | `enabled_tools`, `disabled_tools` | — | manual | Codex MCP docs |
| One bash tool | Vercel d0 | 17 tools → bash + SQL | tokens ~102k → ~61k, success 80 → 100 % | needs a shell | [Vercel](https://vercel.com/blog/we-removed-80-percent-of-our-agents-tools) (2025-12-22) |
| CLI + skill | Microsoft playwright-cli | a skill wraps CLI commands | no first-party number | Checkly measured MCP and CLI about equal (UNVERIFIED either way) | microsoft/playwright-cli README |

Rules that follow for this repo:

1. Claude Code already runs discover (names) and describe (ToolSearch). A server-side describe/dispatch pair on top
   pays the round trip twice. Use it only for the long tail, never for a hot tool (Speakeasy: 2–3× the calls).
2. Merge read-type siblings under one tool with an operation enum, and split an operation back out when a model
   confuses it with a neighbour (GitHub `issue_read`).
3. Keep a merged schema a flat object: one enum and optional per-mode fields, with the per-mode required fields
   checked by the server. The Anthropic API refuses a top-level `oneOf`/`anyOf`/`allOf`, and
   `tests/unit/mcp-schema-handler-agree.test.mjs:125` already pins that.
4. Once validation is server-side, an error must name the missing field and the fix, and a merged tool wants one or
   two examples in its description (Anthropic: 72 → 90 %).
5. Server instructions are the one text every client always pays; write them as a router, search words first.
6. Keep `tools/list` stable and ordered; do not change the list mid-session (prompt cache).
7. `outputSchema` earns its bytes only where a consumer reads structured output.
8. No MCP spec work on tool groups or search has landed; a Progressive Disclosure working group is exploring it as
   extensions. Nothing to wait for.

apex-tools against these rules. Right: routers with an enum (`apex_verify`, `apex_evidence`, `apex_capture`,
`apex_harness_*`), 13 hidden routes that stay callable, `apex_help {tool}` as describe, router-first instructions, a
listing budget pinned by a test. Still costing: the seven capture routes listed beside their router (11.9k chars),
`outputSchema` on 14 tools (9.0k, 3.1k of it the gateway's envelope copied 14 times), `apex_job_start` at 52
properties, five `apex_harness_*` tools where one enum would do.

## 3. Proposals per server

Savings are full-schema chars (÷ 4 for tokens); "CC" is the Claude Code start cost (names + instructions).

### All five: the output gateway

| Change | Saving | Rename |
|---|---:|---|
| Strip `$schema` (chrome-devtools 2,565; playwright 1,368) and `_meta apex/browser-wrapper` (1,978 + 816) in `decorate` | 6,727 | none |
| `outputLevel`: publish the bare enum (no `type`, no `default`) on each tool | ~5,000 of 14,440 (estimate) | none |
| `output_read`: one short schema, the paging prose moved to the instruction sentence | ~4,000 of 8,055 (estimate) | none |
| The gateway instruction sentence: 384 chars × 5 servers, cut to about 120 | ~1,300, **every session of every client** (CC −330 tok) | none |
| A listing allow-list per server, plus ONE dispatch tool for the hidden tail (`tool_call {tool, args}`; describe through the gateway's existing `helpTarget`) | enables the two rows below | none |

A model can only call a tool its client listed, so a hidden third-party tool needs that dispatch tool (a CLI caller
such as `mcp-cli.mjs` or `cdmcp-*.py` reaches it by name already). This is discover/describe/dispatch used where
the research says it belongs: the tail.

### chrome-devtools (47 tools, 51.6k)

- **Allow-list the 29 tools the repo references; hide 18** (19,094 chars, 4.8k tok; CC −180 tok): `get_css_styles`,
  `query_heapsnapshot_objects`, `screencast_start/stop`, six heap-graph tools, `fill`, `fill_form`, `hover`,
  `type_text`, `upload_file`, `handle_dialog`, `drag`, `resize_page`. No upstream flag does this: 1.11.0 has
  category flags and `--slim`, and each category holds a tool the recipes use (`emulate`, traces, network).
- `--no-page-id-routing` drops `pageId` from 30 tools (2,558); `mcp-cli.mjs:283-297` fills it only when asked.
- Later, a `heap {op}` router over the 7 used heap tools (2,316 against ~8.2k). It renames, so
  `cdmcp-measure.py`, `mcp-cli.mjs`, the mcp-probe recipes and five tests move with it.
- Rejected: `--slim` (loses console, network, heap and traces, which is what skill `mcp-probe` is for), and
  dropping `--memoryDebugging` (breaks `cdmcp-measure.py:387-390`).

### playwright-official (26 tools, 22.7k)

- **Allow-list 13, hide 13** (11.1k chars, 2.8k tok; CC −150 tok). Never referenced outside an archived note:
  `click`, `type`, `press_key`, `hover`, `wait_for`, `select_option`, `fill_form`, `file_upload`, `drop`,
  `handle_dialog`, `navigate_back`, `console_messages`, `network_requests`. The skills drive menus through
  `browser_evaluate` and `browser_run_code_unsafe`, which is already a universal dispatch. The filter applies to
  the listing only: the gateway itself calls `browser_tabs` and `browser_close`.
- No upstream lever: `@playwright/mcp@0.0.79` has no flag that removes a core tool.
- Longer term the pin ships `playwright-cli` and its skill (0 schema, a 12.6k-char skill loaded on demand). That
  replaces the server, which Decision A (12-08) kept, so it is recorded here and not proposed.
- Ownership, so a browser agent loads one server: playwright-official for menus, HUD and forms; chrome-devtools
  for `__apex`, emulation, traces, heap, console and network; js-debugger for breakpoints and the CDP profile.

### apex-tools (39 tools, 53.3k)

- **Unlist the seven capture routes behind `apex_capture`** (11,862 chars, 3.0k tok; CC −60 tok). The 12-08
  blocker is gone: `apex_capture` joined the browser-guard matcher (`.claude/settings.json:239`) and
  `APEX_BROWSER` in #9953. What pins them now is ours: the filter in `tools/mcp/apex-workflows.mjs:70-73` and
  `tests/unit/apex-tools-mcp-surface.test.mjs:538-540`.
- **Drop `outputSchema` from the listing** (9,025; at the least the envelope copy, 3,122). Pin: `surface.test.mjs:566`.
- Titles without the "Apex 26 · " prefix (390) and default-valued annotation hints (~1,000).
- Merges, each a router over routes that stay callable by their old names (the #9419 pattern):

  | Router | Members | Now | Merged | Guard |
  |---|---|---:|---:|---|
  | `apex_harness {op}` | auth, sessions, issue, inbox, control | 5,408 | ~1,755 | no browser op; read hints collapse to `control`'s write hints |
  | `apex_job {op}` | start, status, cancel | 6,602 | ~4,117 | `job_start` can boot Chromium: the guard must read `op` |
  | `apex_ui {op}` | fit, inspect, diff, mission_plan | 3,138 | ~1,570 | mixes browser and tree ops: the guard must read `op` |
  | `apex_status {view}` | status, doctor, catalog | 3,602 | ~895 | none; `apex_status` stays the first call |

- Not proposed: `apex_run {tool, args}` over 30 tools (−38.8k). It is the one-tool design rejected on 2026-10-20
  for the guard, annotations and Codex discoverability; those reasons stand.

### apex-lsp (11 tools, 14.7k): the only server sessions call

- **Trims, no rename** (≈ 3.1k chars, 0.78k tok; 50–150 tok off every load): repeated parameter descriptions cut
  to 35 chars (1,069), per-tool boilerplate the instructions already carry ("ONE-based", the row legend, "instead
  of grep": ~700), bounds the server already enforces (1,104), default-valued hints (240).
- **Shape A, 11 → 3**: `lsp {op}` for the seven navigation ops (2,833), `lsp_diagnostics {mode: file|change}`
  (1,240), `output_read`. Full schema 14.7k → 5.7k (−2.25k tok). A `code-hunter` that loads its whole grant pays
  ~4.1k chars where it pays 10.3k now, about **1.5k tokens per subagent**. `lsp_references` and `lsp_callers`
  (36 of 52 calls) are 92 % the same schema. Lost: per-op required fields (`query`, `file`) become server errors,
  and card grants become all-or-nothing, harmless here because every op is read-only and no hook names an lsp tool.
- Shape A is the one rename in this plan worth its cost, and it is not free: 64 files name `lsp_*`, among them
  six card `tools:` lines, `.claude/hooks/lsp-hint.py:195,198`, `tools/mcp/chat-gateway.mjs:922-932`,
  `tests/unit/agent-config.test.mjs:829-831` and ~280 test lines. Old names should stay callable for one release.
- Not proposed: `lsp_query_batch` as the only tool (`args: object` hides every schema from the model).

### js-debugger (27 tools, 30.6k; 0 calls in the sample)

- **Workflow prose into skill `js-debugger`** (~2.2k chars, 0.55k tok): the long descriptions of
  `debugger_control`, `debugger_node_test`, `debugger_state`, `debugger_run`, which the skill already covers.
- Repeated blocks: the `url` description ×4 (980), `pauseToken` ×3, `recoveryKey` ×2, "ONE-based" ×6.
- Shape A, 27 → 9 (`debugger_session`, `debugger_probe`, `debugger_exec`, `debugger_inspect`, `debugger_collect`
  with an `action` enum; `debugger_break`, `debugger_node_test`, `debugger_profile` unchanged): 30.6k → ~20k with
  the prose trim. Lost: `pauseToken` stops being a required field on `evaluate` and `properties`, and a merged
  tool takes the destructive hint. 41 live files name the tools, and `mcp_browser_rules.py:20-21,117-121`
  (`JS_DEBUGGER_TREE`) would have to read `action`, a PROTECTED edit. Low value for a server nobody called.
- An opt-in profile would save 450 tok per Claude Code session and 7.85k per full-schema session. Decision A kept
  the server; the number is here for a later look.

### Subagent cards

Nothing to drop: no card grants a browser server, seven grant no project MCP tool, and the six lsp cards grant
only what they use. `worker` grants `mcp__apex-lsp__*`, which is right. Under Shape A each lsp card's `tools:`
line shrinks to two names.

## 4. Risks that cut across the plan

- **The Codex threshold.** Codex defers MCP tools only at 100 or more (rust-v0.133.0, read 2026-10-20; re-verify).
  Today: 150. After the allow-lists and the capture unlist: 114, still deferred. apex-lsp Shape A takes it to 106,
  and js-debugger Shape A or any apex merge takes it under 100, where Codex would load every schema: about 75k
  chars (≈ 19k tok) at that point. So either the merges stop at 100 listed tools, or `.codex/config.toml` gets
  `enabled_tools` per server first.
- **Hooks keyed on names.** Browser servers match by prefix (`chrome-devtools__.*`, `playwright-official__.*`,
  `js-debugger__.*`), so an allow-list or a gateway dispatch tool stays guarded. apex-tools matches by name: a
  merged tool that mixes tree and browser ops needs an op-aware branch in `.claude/hooks/mcp_browser_rules.py`
  and the matcher, both PROTECTED (Bryce's `config-ok`). `github_rules.py` names no project MCP tool.
- **Tool choice.** ToolSearch and Codex `tool_search` match on names; fewer names means each description carries
  more. Rules 2 and 4 of §2 are the mitigation, and apex-lsp is the place to A/B it (`tools/mcp/lsp-eval.mjs`).
- **Annotations.** A merged tool claims its most permissive member's hints; a client that auto-approves read-only
  tools prompts more.
- **Pinned names.** `tests/unit/apex-tools-mcp-surface.test.mjs` (listing budget 47,000, the "stays listed" set),
  `agent-scope-hooks.test.mjs:330-356`, `tools/mcp/apex-tools-mcp.json`, `tools/mcp/chat-gateway.mjs`
  (`APEX_READS`, lease names), `docs/AGENT-SURFACE.md`, and the skills that name tools. An unlisting touches only
  the listing pins; a rename touches all of them.

## 5. Projected totals

| Step | Listed tools | Full schema ≈ tok | CC start ≈ tok |
|---|---:|---:|---:|
| Today | 150 | 43.2k | 2,740 |
| + gateway hygiene (R1) | 150 | ~39k | ~2,410 |
| + allow-lists on the two third-party servers (R2) | 121 | ~31.5k | ~2,080 |
| + apex-tools capture unlist and `outputSchema` (R3) | 114 | ~26.5k | ~2,020 |
| + apex-lsp and js-debugger trims (R4) | 114 | ~25k | ~2,020 |
| + apex-lsp Shape A (R5) | 106 | ~23k | ~1,960 |
| + apex routers, js-debugger Shape A (R6, R7) | ~80 | ~18k | ~1,750 |

R1–R4 rename nothing, need no PROTECTED edit and keep Codex deferred: 43k → 25k for a full-schema client. The
gateway estimates in R1 are the least certain figures here; `mcp-listing-cost.mjs` settles each after the change.
(R2 adds one dispatch tool per browser server, counted above.)

## 6. Ranked follow-ups

1. **R2 — gateway listing allow-list + tail dispatch; chrome-devtools 47 → 30, playwright-official 26 → 14.**
   ≈ 7.5k tok full schema, ≈ 330 tok per Claude Code session. Files: `tools/mcp/output-level-mcp.mjs`, its test,
   the two server instruction strings.
2. **R3 — apex-tools: unlist the seven capture routes; drop `outputSchema` from the listing.** ≈ 4.7k tok.
   Files: `tools/mcp/apex-workflows.mjs`, `apex-tools-mcp.mjs`, `tests/unit/apex-tools-mcp-surface.test.mjs`
   (budget 47,000 → ~28,000), the instructions' BROWSER line.
3. **R1 — gateway hygiene on all five.** ≈ 4.3k tok full schema, ≈ 330 tok every session of every client.
4. **R5 — apex-lsp Shape A (`lsp {op}` + `lsp_diagnostics {mode}`), old names callable for one release.**
   ≈ 2.25k tok full schema, ≈ 1.5k tok per JS-reading subagent. Needs an `lsp-eval` A/B before and after, and a
   decision on the Codex threshold (106 listed).
5. **R4 — apex-lsp description and bounds trims; js-debugger workflow prose into its skill.** ≈ 1.3k tok.
6. **R6 — apex-tools routers `apex_harness {op}`, `apex_status {view}` (no guard change), then `apex_job {op}`,
   `apex_ui {op}` (op-aware guard, PROTECTED).** ≈ 2.6k tok. Needs Codex `enabled_tools` or the count kept ≥ 100.
7. **R7 — js-debugger Shape A.** ≈ 2.6k tok; 41 files and a PROTECTED hook edit for a server with 0 calls. Last.
8. **Decisions for Bryce, not work:** an opt-in profile for js-debugger and playwright-official (playwright-cli +
   skill in its place), 0.9k tok per Claude Code session and 13.5k per full-schema session; and whether Codex
   gets `enabled_tools`.

### Status (2026-12-15, `mcp-listing-cost.mjs --json`, full-schema chars over all five servers)

| Step | Status | Listed tools | Full chars |
|---|---|---:|---:|
| R1–R4 | landed (phase 1) | 114 | 107,924 |
| R5 `lsp {op}`, `lsp_diagnostics {mode}` | done, #12241 | 106 | 103,294 |
| R6 `apex_harness {op}` | done, #12241 | 102 | 100,925 |
| R6 `apex_status {view}` | open: would list 100 | — | — |
| R6 `apex_job {op}`, `apex_ui {op}` | needs-decision: op-aware guard is PROTECTED | — | — |
| R7 js-debugger Shape A | open, last | — | — |
| Codex threshold (stay ≥ 100 listed, or `enabled_tools`) | needs-decision | — | — |

`apex_harness` carries the write hints of its `control` op, so the `sessions`, `issue` and `inbox` reads are now
reached through a tool hinted destructive; the five route names stay callable with their own hints. Prose that still
names the old `lsp_*` routes outside this PR's paths: `.claude/rules/js-nav.md`, `.claude/rules/claude-config.md`,
`.cursor/rules/`, `plugins/f1-dev-tools/`, `tools/ci/brief.mjs`, `docs/CODE-STANDARDS.md`, `docs/TESTING.md`, and the
PROTECTED `.claude/hooks/lsp-hint.py`. Skills `code-nav`, `renderer-debug` and `audio-debug` also keep the old names:
their `SKILL.md` digests are pinned in `plugins/f1-dev-tools/` (`tests/unit/f1-dev-tools-codex.test.mjs`), so their
rename goes with the Codex workflow review there.

## Re-measure

`node tools/mcp/mcp-listing-cost.mjs --json`; per-tool sizes are `JSON.stringify(tool).length` over each server's
`tools/list`; the loader matrix is the `tools:` line of each `.claude/agents/*.md` plus `.mcp.json`,
`.cursor/mcp.json` and `.codex/config.toml`.
