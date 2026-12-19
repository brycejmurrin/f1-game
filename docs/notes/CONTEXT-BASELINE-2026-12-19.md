# Context baseline — 2026-12-19 (#13836)

Bryce, 2026-12-19 ~03:10Z: "I've noticed our context limits rotation is really fast due to large upfront token use
let's investigate" (D-#13836). Re-measures [CONTEXT-BASELINE-2026-12-17](CONTEXT-BASELINE-2026-12-17.md) with the same
tool and method (`node tools/ci/ctx-baseline.mjs <session.jsonl>`; that note's §Method).

Kind: measurement · Re-measure-by: after the PROTECTED settings patch of #13836 lands (window pin and plugins)

## The window the repo actually gets

| setting / report | value |
|---|--:|
| `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (repo `.claude/settings.json`) | 300000 |
| `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` | 75 |
| `autocompact_state` effective_window, repo cwd (sentinels 1 and 2, source env) | 280k |
| `autocompact_state` threshold, repo cwd | **210k** |
| effective_window / threshold, outside the repo (source experiment, max 400k) | 380k / 367k |

So the pin binds, not the model, and autocompact fires at 210k, not the 224k low end D-087 fitted to. Caps fitted to
224k ran past the real threshold: a worker at `start+100k` ≈ 200k sat 10k under it, inside the 20k margin.

## First turn, this worker session (ISSUE brief, Full Access env, 2026-12-19)

| component | worker 12-19 | worker 12-17 |
|---|--:|--:|
| **first turn (measured)** | **104.2k** | 100.1k |
| tool schemas: builtin | 41.1k | 39.1k |
| tool schemas: claude-code-remote | 35.1k | 35.6k |
| system prompt | 6.3k | 5.7k |
| skills listing | 4.7k | 3.5k |
| CLAUDE.md + AGENTS.md + memory | 3.3k | 3.1k |
| agent-type listing | 2.9k | 2.6k |
| mcp instructions (all) | 4.5k | 4.0k |
| deferred listing (all) | 2.4k | 2.1k |
| brief | 1.2k | 0.7k |
| other injected blocks + hook output | 1.8k | 0.7k |

Chars per token 3.38 (3.55 on 12-17). The anchor orchestrator measured 102.5k the same morning (#13836 body), with a
skills listing of 8.9k: an orchestrator sees more account plugin skills than this worker. This session has three
synced account plugins the game never uses, named in `~/.claude/plugins/synced/*/.claude-plugin/plugin.json`:
`unity`, `skill-creator` and `unreal-engine-skills-for-claude-code`. Its listing also shows a bare `dataviz` skill
whose source this session could not confirm.

## Shipped here (non-PROTECTED)

- `tests/data/fleet-roles.json` `context`: `windowK` 300, `reserveK` 20, `autocompactPct` 75, `autocompactK` 210
  (unit-checked as (window − reserve) × pct), `marginK` 20, `firstTurnK` 105 per role, caps `start+85k` (worker,
  sync, planner, groomer, retro, shepherd; 105 + 85 = 190 = 210 − 20), sentinel `170k` absolute (210 − 2 × 20).
- `tools/ci/brief.mjs`: `SENTINEL_STOP_AT`, `SENTINEL_STOP_MIN_K` (first turn + 30k) and `SENTINEL_STOP_MAX_K`
  (autocompact − margin) read from that file, so a new pin moves them.
- Skill dispatcher `references/rotation.md` §Threshold states the pin, the measured threshold and the re-derive rule.

Follow-up outside this PR's paths: skill fleet `references/sentinel.md` §Launch still carries `"stopAt": "140k"`
(in bounds, so still accepted); it should read 170k.

## PROTECTED (attended guard patch on the PR, D-084)

`.claude/settings.json`: `CLAUDE_CODE_AUTO_COMPACT_WINDOW` 300000 → 400000 (75% kept: threshold ≈ 285k on a 380k
effective window), and `enabledPlugins` false for `unity`, `skill-creator` and
`unreal-engine-skills-for-claude-code` (ids as `<name>@synced`; confirm in a fresh session that each drops from the
skills listing). After it lands, re-fit fleet-roles: `windowK` 400, `autocompactK` 285, worker caps `start+160k`,
sentinel per the cost note in #13836 (a larger context raises each turn's cache-read cost; keep the 3 h / $10
rotation).
