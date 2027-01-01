---
name: agent-config
description: "Use when adding or editing a skill (over skill-creator: SKILL.md, fat body, description), AGENTS.md/CLAUDE.md, hooks, rules, subagents, phone.json prompts, or a description budget fails. Not for: bloat → slim-bloat."
---

# Edit the agent surface — instructions, skills, subagents, hooks

| Surface | Where | Rule |
|---|---|---|
| Instructions | `AGENTS.md` (canonical); `CLAUDE.md` only imports it | edit them here, not with the CLAUDE.md plugins (they write rules into `CLAUDE.md`); add a rule as a hook or test when it must hold every time; a one-clause pointer at the hook replaces its prose; a decision goes to `docs/DECISIONS.md` |
| Nested instructions | `js/track/`, `js/circuits/` `AGENTS.md` | the real file is `CLAUDE.md`; `AGENTS.md` is a symlink to it, never a copy (the root is the reverse) |
| Skills | `.claude/skills/<name>/SKILL.md` + `references/` | a new or edited project skill goes through this skill, not the `skill-creator` plugin (it skips `phone.json`, the mirror and the README row); frontmatter `name` + `description` ("Use when …", one "Not for: X → skill" clause); never `paths:` (a path-gated skill is not offered in a fresh session, so routes to it break); file-scoped text goes in `.claude/rules/` |
| Codex mirror | `.agents/skills/<name>` → `../../.claude/skills/<name>` | `bash tools/env/mirror-skills.sh` after an add/rename; Cursor forks: `.claude/rules/claude-config.md` |
| Subagents | `.claude/agents/<name>.md` | a `tools:` list must hold every `mcp__<server>__*` the body names; enforce read-only with `disallowedTools: Write, Edit, NotebookEdit` (or, for a report writer like `surface-reviewer`, the card hook `tools/hooks/scratch-md-only.sh`); the `.cursor/agents/` set is listed once, in `.claude/rules/claude-config.md`; `.claude/agents/README.md` §Parent and child is the parent/child protocol; a card edit is a CONFIG path (merge-gate `CONFIG_PATH`, also `.claude/memory/`, `.mcp.json`, `package.json`): the PR needs `config-ok` (an agent's covers these routine paths) |
| Area rules | `.claude/rules/*.md` (`paths:` frontmatter) | loads with the matching paths; `npm run gen` regenerates `.cursor/rules` (`gen-cursor-rules.mjs`) |
| Hooks | session hooks: `.claude/hooks/*.sh`/`*.py`, wired in `.claude/settings.json`; card-scoped hooks (`hooks:` in an agent card plus its row in `.claude/hooks/agent_rules.py`, which enforces it): `tools/hooks/` | a must-hold rule lives here, listed in `.claude/rules/claude-config.md`; a PR touching either dir or settings needs Bryce's own `config-ok` label (merge-gate `PROTECTED_CONFIG_PATH`); retest as in §Workflow step 3 |

## Budgets the tests enforce

The figures live in `tests/data/agent-config-budgets.json` (`tests/unit/agent-config.test.mjs` reads them as
`BUDGET.*`), not here; each failure message prints the current total, so trim one to add one.
`node tools/check/skill-budget.mjs [--top N]` lists words and chars per description and the headroom (a user-only or
name-only skill costs 0), then AGENTS.md bytes against `agentsMdBytes`; the rule-line and chain caps only
`node --test tests/unit/agent-config.test.mjs` checks.

- `AGENTS.md` ≤ `agentsMdBytes` (the root-to-nested chain ≤ `agentsChainBytes`, under Codex's project-doc cap) and
  ≤ `agentsMdRuleLines` rule-bearing lines.
- All skill descriptions together under `skillDescriptionWords` / `skillDescriptionChars`; one
  description ≤ `skillDescriptionCharsEach` (the Agent Skills spec cap, stricter than Claude Code's listing cut
  — never raise it); every `→ name` must be a skill or agent. A skill set `skillOverrides: "name-only"` in
  `.claude/settings.json` counts 0, like `disable-model-invocation`, but keeps a valid description.
- `tests/unit/skill-descriptions.test.mjs` (deterministic, no model calls): every model-visible description starts
  "Use when", has a "Not for … → x" clause whose targets exist, shares stemmed content words with its own
  `tests/data/skill-routing/phone.json` prompts and no OTHER description shares more; no skill carries a
  `paths:` gate; every `node|python3|bash tools/…` path a SKILL.md names exists.
- SKILL.md body ≤ 500 lines (`skill-progressive.test.mjs`; keep it far smaller, since only the first ~5k tokens re-attach
  after compaction); frontmatter keys only from `SKILL_KEYS` in `tests/unit/agent-surface.test.mjs`.

## New skill — in order

1. Check `.claude/skills/README.md` and `ls .claude/skills` for a sibling that
   already covers it; extend that one instead when the trigger words overlap.
2. `.claude/skills/<name>/SKILL.md`: `name`, `description` ("Use when …", one
   "Not for: X → skill" clause), keys only from `SKILL_KEYS`; trim another description by what this one adds.
3. `tests/data/skill-routing/phone.json`: add `"<name>": {"fire": [three prompts ≤ 8 words in Bryce's register],
   "near": [{"q": "…", "expect": "<neighbour>"}]}`.
4. `bash tools/env/mirror-skills.sh`, a row in `.claude/skills/README.md`
   (`docs-integrity.test.mjs` checks it), then `npm run gen`; retest as below.

## Fat body → references/

`mcp-probe` is the template (`skill-progressive.test.mjs` pins it): SKILL.md is a thin index (≲150 lines) of
triggers, the route table and the top traps; each recipe or trap list moves to `references/<topic>.md`, linked
from SKILL.md with a "read when …" line, since a reference nobody links is never read (`agent-config.test.mjs` catches
orphans; quick local check: `for f in references/*.md; do grep -q "$(basename "$f")" SKILL.md || echo "$f"; done`).

## Workflow: survey → fix → retest → A/B

1. Survey: spawn agent `surface-reviewer` on the SET of files the change touches (read-only, writes a report to
   `scratch/`): it tests every claim file A makes about file B against B.
2. Fix the description first (it is what routes), then the body.
3. Retest with the local floor (AGENTS.md rule 3, `tooling-fast.mjs --changed`): it selects every unit file that pins an
   edited path (skills, hooks, `phone.json`). Then run `bash tools/env/mirror-skills.sh --check` and `npm run gen:check`
   (`tools/README.md` is generated from `@doc` / `@skill` headers). The PR's tiers run the rest.
4. A/B the routing (optional, model calls). It needs the `claude` CLI on PATH, logged in, and spends one `claude -p`
   per prompt per run per side, each booting every `.mcp.json` server and hook: the whole `phone.json` at `--runs 3`
   on both sides is hundreds of sessions. Score only the moved skills: `node tools/check/route-subset.mjs <skill>…` writes their rows and
   their `near` neighbours' to `scratch/route-prompts.json` (same `{"skills": …}` shape); pass `--prompts`, start at `--runs 1`,
   and run it as one background task. Run it after a fold, a rename or a description rewrite; skip it for body-only edits:
   ```sh
   git worktree add scratch/wt-base origin/claude/f1-game-project-26h3ng
   P=scratch/route-prompts.json
   python3 tools/check/skill-routing-eval.py --prompts $P --root scratch/wt-base --out artifacts/route-base.json --grace 2
   python3 tools/check/skill-routing-eval.py --prompts $P --out artifacts/route-head.json --grace 2
   python3 tools/check/skill-routing-eval.py --compare artifacts/route-base.json artifacts/route-head.json
   ```
   `--alias old=new` scores a renamed or folded skill on the base side; flags: `--help`. Clean up with
   `git worktree remove scratch/wt-base` (`scratch/` is gitignored, so the base tree never shows as untracked).

## Pitfalls

- A fold is only correct when the hub description absorbs the folded trigger
  words (`skill-progressive.test.mjs` pins some); otherwise the workflow is unreachable.
- Never claim a hook, test or function a body names without grepping it.
- A prose-only commit takes the AGENTS.md docs-only fast path; an agent-surface edit still runs step 3.
