# GARDEN-DOCS — docs, skills, and agent cards (2026-12-02)

Summary: five confirmed structure rows where a current skill or card still teaches a retired GitHub MCP route, Cursor is told not to file issues, or the hook index describes the wrong `__apex` call

Kind: survey · Re-measure-by: 2027-01-03 · source:gardener

Deploy tip read: `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0` (merge of #8322, 2026-12-02 22:02 -0800). `version.json` at that tip is `{ "build": 1695 }` and carries no sha. Read-only survey. No PR. Branch `cursor/garden-docs-032b`. Tracking issue: #8329. The create call returned no labels (`403 Resource not accessible by integration` on a follow-up label add). Intended labels: `tracking`, `source:gardener`, `area:tooling`.

Eight slice hunters were launched (docs root, notes, process skills, game skills, agent cards, Cursor rule twins, agent-surface docs, plus prior-art). This note ranks only rows the lead re-read and a finding-verifier confirmed (10/10, 0 refuted). Hunter transcripts had not returned when the note was written, so their rows are not in the table.

Dropped after a check: `docs/PHYSICS.md` on `driveTune` / `setPhysics` matches the code (`lsp_definition` `js/physics/drive-tune.js:6` returns `PACE` and the grip fields; `lsp_references` `driveTune` at `js/game.js:366` shows the `G.PACE` setter at `js/game.js:3150` writing `driveTune.PACE`). The seven `.cursor/rules/*.mdc` twins match `.claude/rules/*.md` apart from the generated frontmatter (`paths:` → `globs:`). `.claude/skills/README.md` lists the same 41 skills that exist on disk. `.claude/agents/README.md` lists the same 14 cards. `docs/WORKERS.md` is a retired stub and no current skill links it.

Not re-reported: #8075 (leases / `claimed` / child-health), #7854 and #8087 (cross-host roles). #8087 already records that a Cursor probe closed the capability gap "issue writes through `gh api`". Row 1 is the sentence that still forbids that route.

## Ranked

| # | Sev | What | Payoff ÷ risk |
|---|---|---|---|
| 1 | high | Cursor vendors forbid `gh api` issue writes | Agents on this host skip the survey's only output |
| 2 | high | Four skills still teach `issue_write`; the guard misses that phrasing | A cap hand-off or a review labels via a retired tool, and CI stays green |
| 3 | high | `pr-reviewer` can read a PR only through GitHub MCP | Cloud and Cursor reviews have no working read |
| 4 | med | Hook index files the ERS sentence under `setPhysics` | An agent mutates pace and grip while asking for an ERS forecast |
| 5 | med | `worker` and `ci-red-triage` still lead with servers the catalog does not mount | A turn is spent on tools the session does not have |

## 1. Cursor issue writes

What/where: `.claude/skills/steward/references/vendors.md:22-23` ("Never use `gh api`, a token read, or a browser to write issues.") against `.claude/skills/steward/references/labels.md:9` ("`gh api` REST is the write route") and `AGENTS.md:22` ("GitHub writes: `gh api` REST") and `AGENTS.md:105` (a launched worker may claim with `gh api` REST).

Mechanism: two homes. Vendors is the Cursor chapter; labels.md and AGENTS.md are the write route since the GitHub MCP retirement (`.claude/rules/claude-config.md:47-48`). A Cursor lane that obeys vendors never files or comments on an issue. #8087 already closed the capability gap; the forbid sentence is what is left.

Player impact: none in the game. Agent payoff: surveys and claims on this host actually land. A player-facing fix that depends on a tracking issue waits on a Claude lane.

Shape: one paragraph in vendors.md pointing at `labels.md` for issue create, comment, and one-label add. Keep the next sentence's ban on `land` / `priority` / `ratchet-raise` via `gh api` (that one is #7854 G1, and it matches labels.md:16-19).

Pin first: `tests/unit/rulebook-guards.test.mjs` does not scan this contradiction (it flags teaching a GitHub MCP write, not forbidding `gh api`). A one-line fixture that vendors.md contains `gh api` as the issue route, or a sentence-home row, would catch a regression.

Risk: low, prose. Do not weaken the protected-label ban.

Collides: no open PR on `vendors.md` or `labels.md` in the search `gardener OR handoff OR vendors.md OR DEBUG-HOOKS OR pr-reviewer`. Adjacent: #8308 edits `.claude/hooks/github-mcp-guard.sh` and `dispatcher/references/orchestrator-brief.md`, not these files.

## 2. Retired MCP write names, and the guard that misses them

What/where, each line still teaching the retired write, against `steward/SKILL.md:19-20` ("GitHub MCP read tools are not the working route"; "write route retired 2026-11-30") and `labels.md:8-13`:

- `.claude/skills/challenge/SKILL.md:30` — MCP `issue_write`, and "never `gh`"
- `.claude/skills/handoff/SKILL.md:23` and `:85` — MCP `issue_write` to add or remove `needs-owner`
- `.claude/skills/handoff/SKILL.md:79-81` — GitHub MCP `pull_request_read`, then `update_pull_request`
- `.claude/skills/gardener/SKILL.md:38` — file the tracking issue with `issue_write`
- `.claude/skills/gardener/SKILL.md:54` — list PR files with `pull_request_read` `get_files`
- `.claude/skills/phone-bridge/SKILL.md:45` — close the issue with `issue_write`

Mechanism: the retirement guard's regex (`tests/unit/rulebook-guards.test.mjs:101-105`) matches "GitHub MCP `issue_write`" and `mcp__github__issue_write`, not a line that only says "MCP `issue_write`" or bare `issue_write`. `node --test tests/unit/rulebook-guards.test.mjs` at this tip: 5 pass, 0 fail. Handoff `:79` says "GitHub MCP `pull_request_read`", which is a read and is outside the write-tool alternation, so it also stays green.

Hurts: an unattended hand-off, a `/challenge` review, a gardener survey, or a phone-bridge close calls a tool the cloud session does not have, or is told never to use `gh`. The label is not added and the issue is not closed.

Shape: point those lines at the `labels.md` recipe (`gh api` POST/DELETE one label, issue comment, issue close). Widen the RETIRED regex so "MCP `issue_write`" and a bare teaching of `issue_write` / `update_pull_request` fail the existing test. Keep `tools:` grants out of that regex (the test's comment says a tools list is not a teaching line).

Pin first: the same test, after the regex widen. It already walks `.claude/skills`.

Risk: a wider regex can flag a history line the `HISTORY` exception does not cover. Run the test and keep any true history line marked retired. Skills are routine agent config (`config-ok` on the later carve), not a hooks/settings PROTECTED path.

Collides: none on these SKILL.md files in that search.

## 3. pr-reviewer has no second read

What/where: `.claude/agents/pr-reviewer.md:9` grants `mcp__github__pull_request_read` and `mcp__github__issue_read`. `:30-32` is the only read of the PR and the linked issue. The file never mentions `gh api`. `steward/SKILL.md:19` says those read tools are not the working route in a cloud session. Root `.mcp.json` mounts apex-tools, playwright-official, chrome-devtools, js-debugger, apex-lsp, and browserstack. No github server.

Mechanism: the card's first step does not exist on this host. `ci-red-triage.md:49-55` prefers the same server but falls through to `gh run view` at `:55`, so a triage can still finish. pr-reviewer cannot.

Hurts: the ready-flip review (steward §Land) returns unread on Cursor and in a cloud session. A bad diff gets no advisory.

Shape: step 1 becomes `gh api repos/brycejmurrin/f1-game/pulls/<n>` and `issues/<n>`, with `get_files` via the pulls files route. Leave the MCP names off the required path. `steward/references/ci-verdicts.md:11` already shows the `gh api` read and may keep MCP as a no-gh fallback; pr-reviewer should match that order, not the reverse.

Pin first: a docs or agent-config assertion that `pr-reviewer.md` contains `gh api` and does not require `mcp__github__pull_request_read` as the only read. No such assertion today.

Risk: low. Claude hosts that still inject a GitHub connector lose nothing if `gh` is present, which cloud sessions have.

Collides: none on `pr-reviewer.md`.

## 4. Hook index attaches a trailing comment to the next hook

What/where: `docs/DEBUG-HOOKS.md:60-61` lists `ersForecast(o)` as "—" and `setPhysics(o)` as "ERS energy forecast (#1629): battery per sector exit + confidence…". `js/agent/apex.js:558` is `ersForecast`, and that sentence is the trailing comment on the same line. `setPhysics` begins at `:559` and patches pace, grip, yaw, and the other drive floors (`lsp_definition` `setPhysics`, body). The hand-written section at `docs/DEBUG-HOOKS.md:3107` describes `ersForecast` correctly. The index is the generated block.

Mechanism: `tools/gen/gen-hooks-table.mjs:91-96` `commentAbove` takes a comment whose end line is `line - 1`. A same-line trailing comment therefore belongs to the next hook when that hook starts on the next line. `seed` at `apex.js:1924` has the same shape but a blank line before `reset`, so its summary is dropped (`DEBUG-HOOKS.md:256` is "—") instead of shifted. `lsp:` `lsp_definition` `ersForecast` → `js/agent/apex.js:558`; `lsp_definition` `setPhysics` → `js/agent/apex.js:559`.

Player impact: none until an agent acts on the index. Payoff: `setPhysics({override, reset})` does not forecast ERS; it invalidates records and can write `G.PACE` (`js/game.js:3150` setter → `driveTune.PACE`). The real forecast is `ersForecast`.

Shape: teach `commentAbove` to claim a comment that ends on the hook's own line before it claims one that ends on `line - 1`. Regenerating the table (`npm run gen`) moves the ERS sentence back to `ersForecast` and gives `seed` its "stream true" summary. Do not hand-edit the generated block (AGENTS.md rule 11).

Pin first: `tests/unit/generated-docs.test.mjs` (`--check` on this block) plus one assertion that the `ersForecast` index cell contains "ERS" and the `setPhysics` cell does not.

Risk: low. A hook that has both a same-line comment and a comment on the previous line needs the same-line one to win. Only two same-line trailing comments exist in `apex.js` (`:558` and `:1924`).

Collides: none on `docs/DEBUG-HOOKS.md` in that search. A generator change later touches `tools/gen/gen-hooks-table.mjs`.

## 5. Cards name servers the repo catalog does not mount

What/where: `.claude/agents/worker.md:5` grants `mcp__github__*` and `mcp__claude-code-remote__*`. `.claude/agents/ci-red-triage.md:9` and `:49-54` prefer `mcp__github__actions_list`, `actions_get`, `get_job_logs`, `get_check_run`, and `pull_request_read`. Same `.mcp.json` list as row 3. `steward/SKILL.md:19-20` is the cloud route (`gh api`, and `gh run view` is already the triage fallback at `ci-red-triage.md:55`).

Mechanism: the `tools:` line is exempt from the retirement regex on purpose (`rulebook-guards.test.mjs:103`, "not a read tool, a `tools:` list"). The body still tells the agent to prefer a server this checkout does not mount. On Claude Code a host connector can still inject those names; a Cursor or cloud session follows the body and misses.

Hurts: a worker spends a turn on `issue_write` / `pull_request_read` before falling through, if it falls through. Triage survives because of `:55`. The worker card does not say `gh api`.

Shape: body of both cards leads with `gh api` and `gh run view`, and says the MCP names are optional when the host actually lists them. Do not delete a `tools:` grant in the same carve as the prose unless a Claude host check shows the connector is gone. That check is a later carve, not this survey.

Pin first: extend the retirement scan, or a small agent-config test, so a card body that says "Prefer the GitHub MCP" without a `gh` fallback fails. Today only the write-route regex exists, and it skips `tools:` lines.

Risk: medium if someone deletes `mcp__github__*` from `worker.md` while a Claude host still injects it. Prose-first keeps that risk down.

Collides: none on these two cards. #8308 is the adjacent hook/brief PR.

## Tools

`node --test tests/unit/rulebook-guards.test.mjs` → 5 pass, 0 fail (the gap in row 2).

Tools used: lsp 11 · grep 33 · read 51 · subagents 9
