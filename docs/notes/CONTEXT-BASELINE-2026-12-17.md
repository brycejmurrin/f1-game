# Context baseline per role — 2026-12-17 (#13310)

Bryce, 2026-12-17 ~19:52Z: "let's re consider our session limits per role and when compaction happens and if we should
change that"; he picked **Trim the start-up load** and **Caps that fit the window** (D-086).

Kind: measurement · Re-measure-by: 2027-01-17

Agrees with [BOOT-CONTEXT-2026-12-17](BOOT-CONTEXT-2026-12-17.md) (101–102k first turn, ~77k harness and connector
tool schemas, measured from `list_events` init): that note proposes the cuts outside the repo; this one adds the
per-component tool and the caps.

## Method

`node tools/ci/ctx-baseline.mjs <session.jsonl>... [--table]` reads a local Claude Code transcript: the first
main-thread assistant `usage` (input + cache read + cache write) is the measured total; the `prompt_snapshot`
attachment carries the system prompt and every tool schema sent on the wire, and the other attachments carry the
injected listings, instructions and hook output. Each row is its characters over the session's chars-per-token ratio
(3.55 here), so rows add up to the measured total. A cloud session's `list_events` page carries no
`prompt_snapshot`, so a role's breakdown needs a local `.jsonl` from inside that session (run the tool there).

## Step 0 — a fresh worker (this session, ISSUE brief, Full Access env, 10 MCP servers + 4 connectors)

| component | worker |
|---|--:|
| **first turn (measured)** | **100.1k** |
| tool schemas (all) | 77.5k |
| · builtin | 39.1k |
| · claude-code-remote | 35.6k |
| · context7 | 2.3k |
| · claude-docs | 0.5k |
| system prompt | 5.7k |
| skills listing | 3.5k |
| CLAUDE.md + AGENTS.md + memory | 3.1k |
| agent-type listing | 2.6k |
| mcp instructions (all) | 4.0k |
| · tinyfish | 0.9k |
| · apex-tools | 0.7k |
| · google-drive | 0.5k |
| · claude-docs | 0.5k |
| · context7 | 0.5k |
| · js-debugger | 0.2k |
| · apex-lsp | 0.2k |
| · chrome-devtools | 0.2k |
| · playwright-official | 0.2k |
| · claude-code-remote | 0.1k |
| brief (first user message) | 0.7k |
| deferred listing (all) | 2.1k |
| · tinyfish | 0.7k |
| · chrome-devtools | 0.3k |
| · js-debugger | 0.3k |
| · apex-tools | 0.2k |
| · google-drive | 0.2k |
| · playwright-official | 0.2k |
| · builtin | 0.1k |
| · claude-docs | 0.1k |
| · apex-lsp | 0.0k |
| other injected blocks | 0.6k |
| SessionStart hook output | 0.1k |

Other roles, first-turn totals from the orchestrator's session-reader (issue #13310 body, 28 sessions): every role
starts in the same ~100k (one harness, one repo prompt; the brief differs by < 2k). The 120–212k "start" figures in the
issue are the first minutes of work, not the start-up load: a skill load (`steward` ~7k), the status reads, and for a
sentinel its first reconcile.

## What the load is

- **~77% is tool schemas the harness sends**: built-in tools 39k (the Artifact tool alone is the largest) and the
  `claude-code-remote` server's 35 loaded tools 36k. Neither is in the repo: no `.mcp.json` line removes them.
- **The repo's own MCP servers are deferred** (`.mcp.json`: apex-tools, apex-lsp, chrome-devtools, js-debugger,
  playwright-official): only names and instructions load, **~2.4k together**. Dropping the three browser servers from a
  worker or sentinel saves ~1.5k (1.5%).
- **Account connectors** (TinyFish, Google Drive, Claude Docs, Context7): ~5.6k, Context7's two eager tools 2.3k of it.
  They are claude.ai connector settings per account, not repo files.
- Repo text: system-prompt share 5.7k, skills listing 3.5k, CLAUDE.md + AGENTS.md + memory 3.1k, agent-type listing 2.6k.

## Shipped here (non-PROTECTED)

- `tests/data/fleet-roles.json` `context`: window 300k, autocompact low end 224k, margin 20k, first turn ~100k per
  role, caps `start+100k` (worker, sync, planner, groomer, retro, shepherd), sentinel 270k absolute (compacts in place,
  D-068), orchestrator none.
- `brief.mjs render` writes the fitted cap (a spec's `start+150k` → `start+100k`); `brief.mjs lint` prints an
  `advisory:` line for a hand-written brief past its cap. Before: a worker's `start+150k` resolved to ~250k, past
  autocompact, and only #11904's clamp (PROTECTED) would catch it. After: the brief itself states a cap that fires ~4k
  under the 204k ceiling.
- rotation.md §Threshold restates the caps and fixes the stale sentinel `start+120k` line (it is `270k` absolute).

## Proposed, PROTECTED (attended patch on the PR)

1. **Pin one window per role** (no session silently on 1M): `CLAUDE_CODE_AUTO_COMPACT_WINDOW=300000` already in
   `.claude/settings.json`; the L2 orchestrator ran 649k because its environment / model default won. Proposal: set the
   same variable in each cloud environment (worker and orchestrator, both accounts) so it binds whatever the model
   default; Bryce picks 300k (today) or 400k for the orchestrator only.
2. **One autocompact threshold**: 224k vs 257.6k comes from two percentages on one window; pin
   the autocompact percentage in settings (variable name to confirm against the Claude Code docs at the attended
   step) so every role compacts at 224k.
3. **Per-role MCP gating**: an `.mcp.json` server wrapper that exits without serving when `APEX_ROLE` names a role that
   never uses it (browser servers off for sentinel / groomer). Worth ~1.5k a session: low value; ship only with (1).
4. **context-cap.py**: read the role cap from `fleet-roles.json` `context` instead of the hard-coded
   `AUTOCOMPACT_FRAC` / `COMPACT_MARGIN_K`, so the numbers have one home.
5. **session-start.sh**: the startup line is already ~0.1k; no trim worth a PROTECTED change.
