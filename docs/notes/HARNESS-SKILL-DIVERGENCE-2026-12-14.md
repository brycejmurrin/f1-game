# Should the agent surface differ per harness? Inventory, churn, vendor docs, a ranked plan (2026-12-14)

Summary: the mirrors are already cheap and mostly right (skills are symlinks, Cursor rules are generated, hooks are adapters over one rule table); the honest answer is KEEP the mirroring and diverge in five small, named places. Nothing is applied here.

Kind: survey · Re-measure-by: 2027-01-31

Bryce, 2026-12-14 ~19:23Z (11:25 AM PT): "launch a fable session looking across our multi harness skills". Tip read:
`4759c250`. Read-only: no skill, rule, hook, mirror, generator, config or AGENTS.md was touched. Bryce picks what to
implement.

## The answer in eight lines

1. **We are not generating copies of skills.** `.agents/skills/<name>` is 40 tracked symlinks into `.claude/skills/`.
   No byte is duplicated. In 29 commits over three months the mirror never needed a commit of its own.
2. **The brief's "40 against 41" is not a gap.** The 41st entry in `.claude/skills/` is `README.md`, the index.
3. **The one real copy tree is `.cursor/rules/*.mdc`**, and a generator has owned it since 2026-10-18. Before the
   generator, 22 of 31 commits there were hand edits with no Claude twin. After it, the 7 generated twins never moved
   alone, bar one catch-up commit.
4. **The churn that remains is in the hand-forked files**: `apex-shared.mdc` (15 solo commits in 8 weeks), the three
   MCP configs (27 commits, only 6 touched all three) and the Cursor and Codex hook adapters (21 commits).
5. **Skill bodies are already close to host-neutral.** Host-specific words sit in 7 of 40 skills, and 20 of the 26
   files that carry them belong to `steward`, `dispatcher` and `fleet`. Forking 40 skills to fix 3 would be the
   wrong trade.
6. **The vendors have converged on our layout.** Cursor (now documented as Grok Build's Agents Window) reads
   `.claude/skills`, `.claude/agents` and, by default, the hooks in `.claude/settings.json`. Codex follows symlinks in
   `.agents/skills`. A mirror is needed for Codex only.
7. **Where the harnesses do differ, we lose behaviour silently**, not bytes: Claude-only frontmatter keys that other
   hosts ignore, a Codex skill list that may no longer show descriptions, no Codex agent cards, and a possible double
   run of our guards in Cursor. Those are the five places to diverge (§Ranked recommendations).
8. **Must stay shared:** `AGENTS.md`, the hook rule tables, the 33 domain skills and the Agent Skills spec limits.

## 1. Inventory: how each mirror is made

| Surface | Source | Twin | How the twin is made | Pinned by | Class |
|---|---|---|---|---|---|
| Instructions | `AGENTS.md` (9,393 bytes) | `CLAUDE.md` (259 bytes, `@AGENTS.md`) | import, no copy | `agent-config.test.mjs` budgets (`agentsMdBytes` 9,400, chain 31,000) | shared, one file |
| Nested instructions | `js/track/`, `js/circuits/` `CLAUDE.md` | `AGENTS.md` beside each | symlink | `agent-config.test.mjs` | shared, one file |
| Skills (40 dirs, 194 `.md`, 1.02 MB) | `.claude/skills/<name>/` | `.agents/skills/<name>` | tracked symlink; `tools/env/mirror-skills.sh` repairs, `--copy` for a Codex build that will not follow links | `agent-surface.test.mjs` ("Codex skill mirror locksteps") | byte-identical by construction |
| Path rules (7) | `.claude/rules/*.md` (`paths:`) | `.cursor/rules/*.mdc` (`globs`, `alwaysApply`) | `tools/gen/gen-cursor-rules.mjs` under `npm run gen`; `--check` | `gen:check`, `rulebook-guards.test.mjs` | generated, frontmatter transformed |
| Cursor entry rule | none | `.cursor/rules/apex-shared.mdc` (2,303 bytes, `alwaysApply: true`) | hand-written, exempt from the generator | `agent-surface.test.mjs` existence | hand fork (Cursor only) |
| Subagent cards | `.claude/agents/*.md` (16 cards) | Cursor reads the same directory; `.cursor/agents/` holds 2 Cursor-only cards; Codex has none | no copy | `agent-surface.test.mjs` key lists; `cursor-agents.test.mjs` | shared file, plus 2 hand forks |
| Hooks | `.claude/hooks/` (rule tables `bash-guard.py`, `github_rules.py`, `protect-files.py`) | `.cursor/hooks/` (4 adapters and `stop-gate.py`), `.codex/hooks/` (3 adapters and `plugin-pull.sh`) | hand-written adapters that translate the payload and call the Claude script | `cross-tool-guards.test.mjs`, `github-guard-parity.test.mjs`, `cursor-stop-gate.test.mjs` | shared policy, per-host adapter |
| MCP servers | `.mcp.json` | `.cursor/mcp.json`, `.codex/config.toml` | hand-edited three times | `agent-surface.test.mjs` lockstep (names and commands) | hand copy, test-pinned |
| Codex plugin | `plugins/f1-dev-tools/` (base) | `variants/codex/` overlay | `tools/agent/build-f1-dev-tools.mjs` builds base + overlay; `--pull` takes Codex's in-place edits back | `f1-dev-tools*.test.mjs` | generated per-host variant |
| Grok bot | bot instructions stored in the bot's own account | `docs/archive/notes/GROK-BOT-PROMPT-2026-12-04.md` | hand; `tools/ci/grok-bot.mjs` reads it back, read-only | none | hand fork outside the repo |

Host-specific text inside the shared skill tree (`grep` over `.claude/skills/**/*.md`, 194 files):

| Words | Files | Skills |
|---|---|---|
| `Codex` / `Cursor` / `Grok` | 12 / 13 / 10 | 4 / 5 / 4 |
| `subscribe_pr_activity`, `send_later`, `send_message` | 10 each | 3 each |
| `create_session`, `list_sessions`, `mcp__claude-code-remote` | 9 | 3 |
| `AskUserQuestion` | 7 | 4 |
| any of the above | 26 | 7: `steward` 10 files, `dispatcher` 7, `fleet` 3, `phone-bridge` 3, `agent-config`, `check-changes`, `code-nav` 1 each |

The other 33 skills (physics, tracks, renderers, audio, UI and the rest) name no host and no host-only tool. Three
reference files already hold the per-host procedure and load on demand: `steward/references/vendors.md` (16 KB),
`steward/references/host-watch.md` (4 KB) and `dispatcher/references/other-hosts.md` (24 KB).

## 2. History: what the mirrors have cost

Method: `git fetch --deepen=6000` gave the full history (35,701 commits, 20,642 non-merge, first commit
2026-06-12). Counts are `git log --no-merges -- <path>`.

| Path | Since | Commits | Of which the mirror moved alone | Reading |
|---|---|---|---|---|
| `.claude/skills` | — | 982 | — | the source |
| `.agents/skills` | 2026-09-10 | 29 | 0 | every one is a skill add, fold or rename that also edited `.claude/skills`; the mirror costs one `mirror-skills.sh` run per rename |
| `.cursor/rules` before the generator | 2026-08-17 | 31 | 22 | hand mirroring; the generator's header records "stale paths lived for weeks" |
| `.cursor/rules` after the generator | 2026-10-18 | 80 | 16 | 64 are a rule edit with its generated twin; 15 of the 16 solo commits are `apex-shared.mdc`, 1 is a twin regenerated late |
| `.cursor/hooks`, `.cursor/hooks.json` | 2026-10-14 | 15 | — | 3 are review fixes on 2026-10-22, the adapter's first shared-ban day; 5 are the Cursor-only stop gate |
| `.codex/hooks`, `.codex/hooks.json` | 2026-10-19 | 11 | — | 2 are Codex-only payload fixes |
| `.mcp.json` / `.cursor/mcp.json` / `.codex/config.toml` | — | 24 / 16 / 7 (27 distinct) | — | 6 touched all three, 8 two, 13 one |
| `.cursor/agents` | 2026-12-07 | 2 | 2 | Cursor-only cards |
| `plugins/f1-dev-tools` | 2026-10-15 | 29 | — | 4 of them in the last 5 days |
| `AGENTS.md` | — | 368 | — | shared |

Commits that exist only because a copy drifted or needed a parity pass:

| Sha | Date | What |
|---|---|---|
| `cb8e6fd93f` | 2026-09-10 | Codex skill mirror and MCP lockstep created (26 links at once) |
| `761671af6d` | 2026-10-14 | one merge rule for every tool; "guard the drift" |
| `d499a92f10` | 2026-10-18 | `gen-cursor-rules` added because hand-mirrored rules drifted |
| `65177a41d5` | 2026-10-20 | Cursor entry rule: MCP bootstrap prose re-synced |
| `f69958fc1b`, `a81881902f`, `8f7c9067f1` | 2026-10-22 | three review-fix commits to the Cursor hook adapter on its first day |
| `d275c919c2` | 2026-10-22 | BrowserStack added to "the lockstepped MCP configs" (three files and the entry rule) |
| `1e2df08ef3`, `3e8abc096f` | 2026-10-26 | a rule trimmed twice to fit a 2 KB twin cap |
| `311ddbdf7f`, `f299859ab3` | 2026-10-26, 10-27 | Codex connector payload differs from Claude's; adapter fixes |
| `4a1e3eb10e` | 2026-10-27 | survey of instruction surfaces for drift |
| `458d70802c`, `a65b84ca4e`, `04c46af1da` | 2026-10-29 to 12-01 | Cursor model wording in `apex-shared.mdc` corrected three times |
| `060d9c54f6` | 2026-11-25 | "rule copies match AGENTS.md" |
| `90328dd271` | 2026-12-01 | a generated twin committed after its source |
| `6f33179d73` | 2026-12-01 | `rulebook-guards` now scans other hosts' rule copies |
| `5796e26258`, `80cc9c99aa`, `f766f37e64` | 2026-12-01 to 12-03 | guard parity G1, G3, G4: a rule one door enforced and another did not |
| `dccd51db16` | 2026-12-01 | Cursor MCP gateway anchored at `workspaceFolder` (Cursor-only difference) |
| `4464817731` | 2026-12-08 | MCP server count corrected in the Cursor entry rule |

Count: about 25 commits in three months trace to a copy that drifted, and about 20 of those are in files a person
writes by hand per host (`apex-shared.mdc`, the MCP configs, the adapters). The symlinked skills and the generated
rule twins account for 2. I could not count parity-test failures on CI: git history does not hold them, and I did
not mine Actions logs.

## 3. Research: how each harness loads instructions

Read 2026-12-14 by a research subagent through WebFetch, official vendor pages only. WebFetch summarises pages with
a small model, so treat each number as "as extracted" and re-read the page before acting on it. Two redirects were
followed and not independently verified: `developers.openai.com/codex/*` to `learn.chatgpt.com/docs/*`, and
`cursor.com/docs/*` to `docs.grok.com/build/agents-window/*`. The second matches `tools/ci/grok-bot.mjs`, which
already calls the product "Grok Build (formerly Cursor)". Cursor and Grok therefore share one doc set: the "Agents
Window" pages use `.cursor/` paths, the "Terminal UI" (Grok CLI) pages use `.grok/`.

| Capability | Claude Code [A] | Codex [B] | Cursor / Grok Build Agents Window [C] | Grok CLI [D] |
|---|---|---|---|---|
| Always-on instructions | `CLAUDE.md` chain, `@import` to 4 hops; reads `AGENTS.md` natively only when no `CLAUDE.md` exists | `AGENTS.md` root to cwd, one file per directory, 32 KiB `project_doc_max_bytes`, stops adding at the cap | `AGENTS.md` root and nested; `.cursor/rules/*.mdc` with `alwaysApply: true` | `AGENTS.md`, `CLAUDE.md`, `.grok/rules/*.md`, no size cap |
| Path-scoped rules | `.claude/rules/*.md` with `paths:` | none (`.rules` files are command policy, not prose) | `.mdc` with `globs`; a plain `.md` there is ignored | reads `.claude/rules/*.md` with frontmatter stripped, so they are ALWAYS on; `.mdc` not loaded |
| Skill directories | `.claude/skills` only | `.agents/skills` only (cwd up to the repo root); symlinks followed; `.codex/skills` not listed | `.agents/skills`, `.cursor/skills`, and for compatibility `.claude/skills`, `.codex/skills` | `.grok/skills`, `~/.agents/skills` |
| Skill frontmatter honoured | `name`, `description`, `when_to_use`, `disable-model-invocation`, `user-invocable`, `allowed-tools`, `model`, `effort`, `context`, `agent`, `hooks`, `paths`, more | `name`, `description`; invocation policy lives in `agents/openai.yaml` (`policy.allow_implicit_invocation`); other keys unconfirmed | `name`, `description`, `paths`, `disable-model-invocation`, `metadata` | as Cursor, plus `user-invocable`; `allowed-tools` informational; `model`, `effort` accepted, not applied |
| Skill list budget | 1% of the window; 1,536 chars per entry; least-used descriptions dropped first | 2% of the window (8,000 chars when unknown); from CLI 0.176.0 the list is names and locations only unless `features.omit_skill_descriptions=false` | not stated | not stated |
| After compaction | each invoked skill re-attached, first 5,000 tokens, 25,000 shared | not stated | not stated | not stated |
| Subagent cards | `.claude/agents/*.md`; `tools`, `disallowedTools`, `hooks`, `model`, `maxTurns`, … | `.codex/agents/*.toml` (`name`, `description`, `developer_instructions`, optional `model`); built-ins `default`, `worker`, `explorer` | `.cursor/agents`, `.claude/agents`, `.grok/agents`; honours only `name`, `description`, `model`, `readonly`, `is_background`; no tool allowlist | `.grok/agents`; keys unconfirmed |
| Hooks | `.claude/settings.json`, 35 events, exit 2 blocks `PreToolUse` | `.codex/hooks.json`, hash-trusted; `PreToolUse` blocks; skipped in an untrusted project | `.cursor/hooks.json`, camelCase events; ALSO loads `.claude/settings.json` hooks by default (third-party configs on), mapping `Bash`→`Shell`, `Edit`→`Write` | `.grok/hooks/*.json`; also reads `.claude/settings.json` hooks; needs `/hooks-trust` |
| Tool names in matchers | `Bash`, `Edit`, `Write`, `Agent`, `Skill` | `Bash`, `apply_patch` (matches `Edit`, `Write`), `spawn_agent` (matches `Agent`) | `Shell`, `Write`, `Delete`, `Task`, `MCP:<name>` | Claude names mapped |

Open standards: the Agent Skills spec [E] requires `name` (≤ 64 chars, equal to the directory name) and
`description` (≤ 1,024 chars), recommends a body under 500 lines and about 5,000 tokens, and lists `allowed-tools` as
experimental. `agents.md` [F] specifies plain Markdown with no fields; the closest file wins.

What this means for us:

- **A mirror is needed for Codex only**, and a symlink satisfies it. Cursor reads `.claude/skills` and
  `.agents/skills` both; whether it lists each skill twice is unconfirmed (check 1 below).
- **Our budgets already match the strictest host.** `skillDescriptionCharsEach` is 1,024 (the spec). The description
  total is 9,412 chars: inside Claude's 1%, inside Codex's 2% of a 272k window, over Codex's 8,000-char fallback.
- **Routing by description may not work on Codex today.** All 38 model-visible skills route on a "Use when …"
  description. If the 0.176.0 default holds, Codex sees names and paths only.
- **Claude-only frontmatter is silently dropped elsewhere.** Two skills set `disable-model-invocation`; Codex has no
  such key. Sixteen cards set `tools`, 13 set `disallowedTools`, 15 set `hooks`; Cursor reads the same cards and
  honours none of the three, so a "read-only" card is read-only in Claude Code alone. `agent-surface.test.mjs`
  already forbids `readonly: true` on the Cursor cards because they need the shell.
- **Our guards may run twice in Cursor.** `.cursor/hooks.json` wires adapters to the Claude rule tables, and Cursor's
  documented default also loads the hooks in `.claude/settings.json`.
- **`.claude/rules/` would be always-on in the Grok CLI** (about 20 KB with the scoping stripped). No lane uses the
  Grok CLI in this repo today; the Grok bot runs on Grok Build cloud agents.

Sources, all read 2026-12-14:

- [A] <https://code.claude.com/docs/en/memory>, <https://code.claude.com/docs/en/skills>,
  <https://code.claude.com/docs/en/sub-agents>, <https://code.claude.com/docs/en/hooks>,
  <https://code.claude.com/docs/en/tools-reference>
- [B] <https://learn.chatgpt.com/docs/agent-configuration/agents-md>, <https://learn.chatgpt.com/docs/build-skills>,
  <https://learn.chatgpt.com/docs/agent-configuration/subagents>, <https://learn.chatgpt.com/docs/hooks>,
  <https://learn.chatgpt.com/docs/config-file/config-basic>, <https://learn.chatgpt.com/docs/agent-configuration/rules>
- [C] <https://docs.grok.com/build/agents-window/rules>, <https://docs.grok.com/build/agents-window/skills.md>,
  <https://docs.grok.com/build/agents-window/subagents.md>, <https://docs.grok.com/build/agents-window/hooks.md>,
  <https://docs.grok.com/build/agents-window/reference/third-party-hooks.md>,
  <https://docs.grok.com/build/agents-window/cloud-agent/capabilities.md>
- [D] <https://docs.grok.com/build/features/project-rules.md>,
  <https://docs.grok.com/build/features/skills-plugins-marketplaces.md>,
  <https://docs.grok.com/build/features/subagents.md>, <https://docs.grok.com/build/features/hooks.md>
- [E] <https://agentskills.io/specification> · [F] <https://agents.md>

Earlier notes this builds on: `MULTI-AGENT-CODEX-CURSOR-2026-11-25.md` (capability table and gaps 4, 5, 6, 9),
`CODEX-SELF-REPORT-2026-12-04.md` (rows 8, 12), `ROLES-SKILLS-REVIEW-2026-12-03.md` §Cross-host.

## 4. Ranked recommendations

Verdict per family first:

| Family | Verdict | Evidence |
|---|---|---|
| `AGENTS.md` + `CLAUDE.md` import | **keep shared** | every host reads it; 9.4 KB against Codex's 32 KiB; it carries the safety rules and the Coordination grants the Claude classifier reads |
| 33 domain skills | **keep mirrored (symlink)** | no host words in them; 0 mirror-only commits in 29 |
| `steward`, `dispatcher`, `fleet`, `check-changes` | **keep one source, split by reference file** | host verbs already sit in `vendors.md`, `host-watch.md`, `other-hosts.md`; finish that split instead of forking the skill (rank 3) |
| Skill frontmatter | **generate the per-host part** | Codex needs `agents/openai.yaml` for what `disable-model-invocation` does in Claude (rank 2) |
| Path rules | **keep generated** | the generator ended the hand drift; the twins have not moved alone since |
| `apex-shared.mdc` | **keep forked, shrink it** | it is the Cursor entry and must exist; 15 solo commits come from facts it restates (rank 4) |
| Subagent cards | **generate per-host variants from the Claude card** | Cursor ignores `tools`/`disallowedTools`/`hooks`; Codex has no cards at all (rank 5) |
| `.cursor/agents/` 2 cards | **keep forked** | Cursor-only roles, Cursor tool names in the body |
| Hook rule tables | **keep shared** | one table behind every door is what the parity tests pin |
| Hook adapters | **keep forked** | payload shapes and tool names differ per host by design; check the double run (rank 1) |
| MCP configs | **generate two from one** | 21 of 27 commits touched fewer than all three (rank 6) |
| Codex plugin | **keep as built** | base plus overlay is already the "one source, per-host variant" shape |

Ranked, cheapest evidence first. Ranks 1 and 2 start with a measurement on the host, because the vendor facts are
"as extracted".

1. **Measure before changing anything (one Cursor session, one Codex session, no edits).** (a) In Cursor: does the
   skill picker list each skill once or twice, and does one shell call fire both `.cursor/hooks/shell-guard.sh` and
   the mapped `.claude/settings.json` `PreToolUse` hook? (b) In Codex: does the session's skill list carry
   descriptions or names only, and how many of the 40 appear? Record both in this note's successor. Everything below
   that cites a vendor default depends on these two readings.
2. **Codex skill routing (generate).** If 1b shows names only: set `features.omit_skill_descriptions = false` in
   `.codex/config.toml`, and generate `agents/openai.yaml` with `policy.allow_implicit_invocation: false` for the
   skills that set `disable-model-invocation`. The file lives inside the skill directory, so the symlink carries it
   and Claude Code ignores it. This is a per-host variant with no fork.
3. **Finish the host split inside the three coordination skills (one source, references per host).** Keep each
   `SKILL.md` body to host-neutral verbs ("watch the PR", "report to the orchestrator") and move every named
   Claude-only tool (`subscribe_pr_activity`, `send_later`, `send_message`, `AskUserQuestion`) behind the existing
   per-host reference. The job is small: `steward/SKILL.md` (15 KB, loaded whole on every host) names a
   Claude-only tool on 6 of its 158 non-blank lines, and the rest sit in reference files. Do not fork the skill: its lane procedure, labels and gates are the same
   on every host, and a fork would need a parity test for exactly the rules that must not drift.
4. **Shrink `apex-shared.mdc` to pointers.** Its 15 solo commits were corrections to facts it restates: the MCP
   server count, the Cursor model slug, the cloud bootstrap steps. Leave the routing lines and the "read AGENTS.md"
   line, and point at `docs/AGENT-SURFACE.md` §Bootstrap and `vendors.md` for the rest. It stays hand-written.
5. **Subagent cards: generate, do not copy.** Add a generator beside `gen-cursor-rules.mjs` that reads
   `.claude/agents/<name>.md` and emits (a) `.codex/agents/<name>.toml` for the read-only cards an orchestrator on
   Codex needs first (`finding-verifier`, `ci-red-triage`, `pr-reviewer`, `verify-agent`), body as
   `developer_instructions`; (b) nothing for Cursor, which reads the Claude card, but a test row that every card
   whose Claude frontmatter sets `disallowedTools: Write, Edit` also states the no-edit rule in its body, because the
   body is the only part Cursor enforces. The two `.cursor/agents/` cards stay hand-forked.
6. **MCP configs: generate `.cursor/mcp.json` and the `[mcp_servers.*]` tables from `.mcp.json`.** The plugin builder
   already derives its manifests this way. Per-host differences (the `${workspaceFolder}` anchor, Codex timeouts)
   become generator options instead of hand edits. Lowest rank: the lockstep test already catches a miss.

Explicitly not recommended:

- **Forking skills per harness** (`.cursor/skills/`, real files in `.agents/skills/`). It multiplies 1.02 MB by
  three, needs a parity test per pair, and the history shows hand copies drift within weeks.
- **A `.grok/` tree.** No lane runs the Grok CLI here. Revisit if one does; note then that `.claude/rules/` loads
  always-on there.
- **Dropping the Codex mirror** on the strength of Cursor reading `.claude/skills`. Codex does not.

### Target layout

```
AGENTS.md                      shared, hand-written (CLAUDE.md imports it)
.claude/skills/<name>/         the one source for every host
  SKILL.md                     host-neutral body
  references/<host>.md         host verbs (exists today for steward and dispatcher)
  agents/openai.yaml           GENERATED, only where Codex needs an invocation policy
.agents/skills/<name>          symlink (unchanged)
.claude/rules/*.md             source
.cursor/rules/*.mdc            GENERATED (unchanged); apex-shared.mdc hand-written, pointers only
.claude/agents/*.md            source for cards
.codex/agents/*.toml           GENERATED from the Claude card, read-only cards first
.cursor/agents/*.md            hand-written, Cursor-only roles
.claude/hooks/                 rule tables, shared
.cursor/hooks/ .codex/hooks/   adapters, hand-written per host
.mcp.json                      source
.cursor/mcp.json, .codex/config.toml [mcp_servers]   GENERATED
```

### Migration order

1. Rank 1 measurements (no PR; a comment or a short note).
2. Rank 4, a prose PR on `.cursor/rules/apex-shared.mdc`.
3. Rank 2, a config PR on `.codex/config.toml` plus the generator and its `--check`. `.codex/` is a config path, so
   it needs `config-ok`.
4. Rank 3, one PR per skill (`steward`, then `dispatcher`, then `fleet`), each with skill `agent-config`'s
   survey and retest; body-only edits, so no routing A/B.
5. Rank 5, the card generator with four cards; grow the list only when a Codex orchestrator asks for a card.
6. Rank 6 when the MCP roster next changes.

### What must stay shared

- `AGENTS.md`: the loop, session rules 1 to 13, §Coordination (labels, `hold`, who merges, the worker grant) and the
  physics contract. One file, every host, under Codex's cap.
- The rule tables behind the guards (`bash-guard.py`, `github_rules.py`, `protect-files.py`) and the parity tests
  that hold every door to them.
- The domain skills and the description budgets set to the Agent Skills spec.
- GitHub as the only state store: labels, the PR body and comments read the same from any host.

## Limits of this survey

- Vendor facts came through a summarising fetch and two unverified redirects; none was tested on a live host.
- CI parity-test failures were not counted (not in git history).
- The Grok bot's stored instructions were not read (no account key in this session); the bot row rests on
  `tools/ci/grok-bot.mjs` and `GROK-BOT-PROMPT-2026-12-04.md`.
