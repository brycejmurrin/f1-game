# GitHub inbox CLI and MCP adapter

> **Historical record.** Nothing described here runs. The inbox was a read-only
> SQLite mirror of GitHub issue comments (#4387, #4394), with a CLI, a versioned
> message-envelope codec and four `apex_inbox_*` MCP tools. The MCP tools and their
> stdio adapter `mcp/inbox-mcp.mjs` were deleted on 2026-11-03 (agent-surface reset
> §4.8); the CLI, its store and the codec had no caller and were deleted on
> 2026-12-30 (#15581). GitHub is the only state store: the GitHub MCP and
> `node tools/ci/issue-read.mjs <n>` read the same comments. The usage text and the
> envelope format are in this file's git history before #15581.

What follows is the part that was never about the CLI: the 2026-10-30 activation
proposal and provider findings, kept as evidence, not as a plan.

## Host activation proposal — not applied

Prefer deploying the reviewed code behind the already configured `apex-tools`
server and refreshing the actual host catalog. This avoids adding server entries,
changing hooks or widening tool permissions. The current F1 hosted gateway binds
its own checkout, not automatically this PR worktree; never pull into another
session's checkout to activate these tools.

For a runtime that has no existing apex-tools connection, a concrete standalone
registration would have executed `node /APPROVED/CHECKOUT/<mcp/inbox-mcp.mjs>` with
only the four named tools enabled. The absolute checkout/mount, Node version,
server authentication and host support must be validated for each runtime.
A stdio server is not a remote HTTPS service merely because its URL is published.
A ChatGPT connected app is distinct from Codex CLI TOML or Claude Code settings.

Any required settings, hooks or permission-policy edits remain a separate
reviewable activation step under the user's existing approval boundary. None
were changed by this implementation. Primary host references:
[Codex MCP](https://developers.openai.com/codex/mcp/),
[Claude Code MCP](https://code.claude.com/docs/en/mcp),
[Cursor MCP](https://cursor.com/docs/context/mcp).

## Provider readiness and Grok ownership

Live discovery confirms `apex_cursor_agents` is exposed through F1 Cloud MCP,
but bounded list calls return `no_key` for missing server `CURSOR_API_KEY`.
Its empty local ownership list is not an inventory of Grok's bots. Do not insert
Grok-owned IDs into it or launch replacement bots. The live short tool description
still names retired skill `agent-fleet`, while full help names `steward`; refreshing
that hosted metadata remains a deployment concern, not a reason to restore the
retired skill.

No authenticated independent Codex/Claude coding-session management MCP was
verified in this session. Codex Document Control addresses documents, not coding
sessions. The existing `tools/env/codex-cloud-history.py` is a read-only history
exporter, not a messaging or wake API; only its help was tested here.

For Grok Bot, the documented routine webhook is a possible incoming route:
register one narrow routine with a fixed repository/recipient mapping, keep its
URL/key in host secret storage, and send only a source message ID after a canary
is explicitly activated. HTTP 200 is provider acceptance, not completion. Grok
retrieves current source and follows up with its owned Cursor task. A separate
nonce reply must correlate to the source and provider run, through a permitted
receipt route. The actual user's manager host/routine is still unverified.
[Routine contract](https://cursor.com/help/grok-bot/routines).

First canary proposal: one disposable existing task, one nonce, no implementation
work, no new launch, an expiry, a reply bound to the source, then duplicate/busy/
wrong-owner tests. Codex and Claude require their own owned-runtime adapters and
independent canaries; native children do not establish those connections. Missing
authentication or settings cannot be repaired by pretending tool exposure is
successful delivery.
