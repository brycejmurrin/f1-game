# Worker boot context — where the first-turn ~102k goes (2026-12-17)

Summary: a launched worker's first turn is 101–102k tokens; the repo controls about 11k of it, and about 77k is
up-front tool schemas from the harness and account connectors; this note splits the load, records the AGENTS.md
trim and proposes the cuts outside this PR's paths.

Kind: measurement · Re-measure-by: 2027-01-17

Task `fix-retro-context`, retro row C-R1 (#13082: first-turn p50 100.4k over 119 sessions, peak p50 164k, done-when
p50 ≤ 70k). Builds on [MCP-CONTEXT-DIET-2026-12-08](MCP-CONTEXT-DIET-2026-12-08.md) (108.9k then) and the #12316
breakdown (comment 7795974781, 101.0k). Tree `d4191dd2`.

## 1. Measured first turns

Exact API usage (`input + cache_creation + cache_read`) of the first assistant message, read with `list_events`
(agent `session-reader`) and `session-transcript.mjs <jsonl> --ctx`:

| Session | Role | First turn | After the steward load | Init |
|---|---|---:|---:|---|
| `session_017YzwxvTVtS9ZSMagWzHvCz` (I12634, 05:14Z) | issue worker | 101,060 | 108,151 (+7,091) | 263 tools, 13 MCP servers, 21 agents |
| `session_017YzwxzpSKyjZ39Ma3D6VDW` (this one, 09:07Z) | TASK worker | 101,981 | 109,102 (+7,121) | 263 tools, 13 MCP servers, 21 agents |

**The connector change did not reach workers.** Bryce turned six claude.ai connectors off at ~05:44Z (#12316,
the 05:44Z comment: Claude Docs, Google Docs, Drive, Academy, TinyFish, three.js). This session started 3.4 h later and still
lists all six (13 MCP servers; their instruction blocks and deferred names are in its first turn below). Likely
cause, not verified: `create_session` children inherit the launching orchestrator's connector set, and the
orchestrator started before the change; or the toggle does not cover Claude Code cloud sessions.

## 2. Breakdown of this session's first turn (101,981 tokens)

Characters are the attachment payloads in the local transcript (`~/.claude/projects/<dir>/<session>.jsonl`, entries
before the first assistant turn); tokens ≈ chars / 4 (±25 %, enough to rank). The remainder is what the API
counts but the transcript does not carry: the `tools` schemas.

| Load | Chars | ≈ tok | Controlled by |
|---|---:|---:|---|
| AGENTS.md import (before → after this PR) | 9,366 → ~8,800 | 2.3k → 2.2k | repo, **this PR** |
| CLAUDE.md | 256 | 0.1k | repo |
| Memory index | 2,902 | 0.7k | repo (#12958 slims it) |
| SessionStart output (2 hook lines) | 393 | 0.1k | repo, guard path |
| Skill listing (63 skills) | 13,495 | 3.4k | repo (`.claude/skills` descriptions) |
| Agent listing (21 agents) | 9,849 | 2.5k | repo (`.claude/agents`) + 4 built-ins |
| Project MCP instructions (apex-lsp, apex-tools, chrome-devtools, js-debugger, playwright) | 4,931 | 1.2k | repo (`.mcp.json`, `tools/mcp/`) |
| Project MCP deferred names | 3,715 | 0.9k | repo |
| **Repo subtotal** | **44,907** | **≈11.2k** | |
| Connector MCP instructions (Docs, Drive, Academy, Google Docs, TinyFish, Context7) | 10,041 | 2.5k | Bryce's account |
| Connector deferred names (+ three.js) | 3,873 | 1.0k | Bryce's account |
| claude-code-remote instructions, built-in deferred names, tool-hosts notice | 2,024 | 0.5k | harness |
| Harness system prompt | 21,191 | 5.3k | harness |
| Launch brief | 4,145 | 1.0k | orchestrator (`tools/ci/brief.mjs`) |
| Environment, model, date, session, auto-mode notices | ~1,700 | 0.4k | harness |
| **Attachments total** | **97,771** | **≈24.4k** | |
| **Up-front tool schemas** (remainder: built-ins incl. Agent and Artifact, ~37 claude-code-remote tools, Claude Docs and Context7 tools) | not in transcript | **≈77.5k** | harness + connectors |

Turn 2 adds the steward skill body: 17,293 chars, **+7.1k** on every launched worker's first act.

What this means for the done-when: deleting every repo-controlled load above leaves ≈90.8k. A first turn ≤ 70k
needs ≈20k more out of the tool schemas, which the repo does not write.

## 3. What this PR changed

AGENTS.md 9,389 → 8,844 bytes (−545 B, ≈ −135 tok on every session, every host). No rule removed; each cut line has
its home elsewhere:

- The header's "Three.js uses WebGPU, falling back to WebGL2" (the §Layout `gfx.js` line says it), "`CLAUDE.md`
  imports it", and the duplicate `.cursor/rules/apex-shared.mdc` pointer (§Cursor Cloud keeps it).
- §Seeing the game: the `__apex` member list, `agent.mjs` and `apex_eval {vm:true}` (`docs/DEBUG-HOOKS.md`, skill
  `agent-view`); three steps to two.
- Rules 6 and 11, which a hook enforces, shrink to the rule plus the hook's name (the hook's refusal carries the
  detail).
- §Layout: the picker-roster and `lazy-bundles.js` detail (`docs/ARCHITECTURE.md`), "(names and writability, not
  types)" (`types/game-ctx.d.ts` header).

SessionStart output was left alone: 393 chars (≈0.1k) is not worth a protected-path patch.

## 4. Proposed cuts outside this PR's paths (not edited here)

Ranked by tokens saved per launched worker.

| # | Cut | ≈ tok | Path / owner |
|---|---|---:|---|
| 1 | Find why the six connectors still load (launch a worker from an orchestrator started after the toggle; read its init `mcp_servers`). If inheritance is the cause, rotate the orchestrator. | ~3.0k listed (§5) + Claude Docs' 3 up-front schemas | Bryce's account; orchestrator |
| 2 | Thin the steward SKILL.md body to an index (the `mcp-probe` template): §Red, §Land, §After land, §CI move to `references/`; a worker reads them when it gets there | ~3–4k of the +7.1k | `.claude/skills/steward/` (skill `agent-config`) |
| 3 | Per-role MCP profile: tooling and docs workers start without chrome-devtools, playwright-official and js-debugger (0 calls in the 2026-12-08 sample) | ~1.2k (§5) | `.mcp.json` (guard path: a GUARD-PATCH), launcher |
| 4 | `skillOverrides: "name-only"` for orchestrator- and fleet-only skills a worker never routes to (`dispatcher`, `fleet`, `round`, `handoff`, `phone-bridge`, …) | ~1–1.5k | `.claude/settings.json` (PROTECTED) |
| 5 | Shorter descriptions on orchestrator-only agent cards (`sentinel-pass`, `shepherd-pass`, `session-reader`, `gardener`) | ~0.5k | `.claude/agents/` (CONFIG) |
| 6 | Brief template: drop lines that restate AGENTS.md (GUARD PATHS, WRITES, SHIP) and cite the rule instead | ~0.3k | `tools/ci/brief.mjs` |
| 7 | Ratchet `agentsMdBytes` 9400 → 8850 so this trim holds | 0 (keeps the 0.135k) | `tests/data/agent-config-budgets.json` |

Even with 1–6, a worker boots at ≈88–90k. The retro's ≤ 70k target is a harness question (up-front tool schemas,
mostly claude-code-remote and Artifact), not a repo one; re-scope C-R1's done-when to the repo subtotal
(≈11.2k → ≤ 8k) plus the steward load.

## 5. Worker profile — what each server costs a worker

Listed cost = its MCP instruction block + its deferred tool names in this session's first turn (chars / 4). A
server whose tools load up front (Claude Docs, Context7) also costs its schemas, which the transcript does not
carry.

| Server | Kind | Instructions | Deferred names | ≈ tok | Worker profile |
|---|---|---:|---:|---:|---|
| TinyFish (`813042a4…`) | connector | 3,133 | 2,556 | 1.4k | off (Bryce's account) |
| Google Drive (`2386d371…`) | connector | 1,932 | 620 | 0.6k | off (Bryce's account) |
| Claude Docs (`1a59c906…`) | connector | 1,875 | 247 | 0.5k + 3 up-front schemas | off (Bryce's account) |
| Claude Academy (`24f71440…`) | connector | 1,188 | 225 | 0.35k | off (Bryce's account) |
| Google Docs (`57ebd7d4…`) | connector | 112 | 106 | 0.05k | off (Bryce's account) |
| three.js viewer (`8810dc72…`) | connector | 0 | 119 | 0.03k | off (Bryce's account) |
| Context7 (`e4d9838f…`) | connector | 1,801 | 0 | 0.45k + 2 up-front schemas | keep (three.js API checks) |
| chrome-devtools | project | 587 | 1,191 | 0.45k | off for non-browser workers (GUARD-PATCH: `.mcp.json`) |
| js-debugger | project | 715 | 980 | 0.4k | off for non-browser workers (GUARD-PATCH) |
| playwright-official | project | 574 | 593 | 0.3k | off for non-browser workers (GUARD-PATCH) |
| apex-tools | project | 2,359 | 874 | 0.8k | keep |
| apex-lsp | project | 696 | 77 | 0.2k | keep (js/ workers) |
| claude-code-remote | harness | 336 | (up front) | 0.1k + ~37 up-front schemas | keep (launch, messaging, PR watch) |

The six connectors Bryce already turned off total ≈3.0k listed plus Claude Docs' schemas; the three browser servers
≈1.2k. Together ≈4.2k of the ≈77k schema-and-listing block: the rest is the harness's own up-front tools.

Cost (retro-deep-tokens-io, #13177): cache reads of this boot prefix are 57–74 % of a worker's cost, output 1–2 %,
median $6.18 per shipped PR. Every token cut from the boot prefix is paid back once per turn, so the profile saves
more than its share of the first turn suggests.

## Re-measure

```sh
node tools/ci/session-transcript.mjs ~/.claude/projects/-home-user-f1-game/<session>.jsonl --ctx | head -3
```

For the split, sum `JSON.stringify` lengths of each `attachment` entry before the first `assistant` entry in the
same file (`mcp_instructions_delta.addedBlocks` and `deferred_tools_delta.addedLines` split by server name).
