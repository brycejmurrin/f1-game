# GARDEN-DOCS — docs, skills, and agent cards (2026-12-02)

Summary: five confirmed structure rows where a current skill or card still teaches a retired GitHub MCP route, Cursor is told not to file issues, or the hook index describes the wrong `__apex` call

Kind: survey · Re-measure-by: 2027-01-03 · source:gardener

Deploy tip read: `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0` (merge of #8322, 2026-12-02 22:02 -0800). `version.json` at that tip is `{ "build": 1695 }` and carries no sha. Read-only survey. No PR. Branch `cursor/garden-docs-032b`. Tracking issue: #8329. The create call returned no labels (`403 Resource not accessible by integration` on a follow-up label add). Intended labels: `tracking`, `source:gardener`, `area:tooling`.

Eight slice hunters reported after the first five rows were filed. Those rows stayed. The addendum is the new lines the lead re-read. Duplicates of rows 1–5 (handoff, gardener, challenge `issue_write`, vendors vs `gh api`) are not repeated. A finding-verifier had already confirmed the first ten claims (10/10, 0 refuted).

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

## Addendum (hunters returned)

### 6. Local fleet sweeps vs the floor

What/where: `docs/TESTING.md:186` ("+ `npm run test:sweeps` if you touched the fleet build's inputs") against `docs/VERIFICATION.md:24` ("locally only the floor (rule 3): never `npm run test:sweeps` here"). The same TESTING cell then says `deploy.mjs` and ci.yml's sweeps job make the calls. `.claude/skills/check-changes/references/deploy.md:62-64` repeats a local `npm run test:tooling-fast` "always" and `npm run test:sweeps` under "Union verification", after `:47-49` has already called that block the manual equivalent for when `deploy.mjs` itself is broken.

Mechanism: the geometry row's first command is the one VERIFICATION forbids on this box. The deploy.md bullets do not repeat "only when the tool is broken".

Hurts: a geometry edit runs the fleet sweeps locally (long, and the box is the one VERIFICATION says cannot time them) instead of the floor plus CI's sweeps job.

Shape: TESTING.md:186 becomes "CI's sweeps job; do not run `npm run test:sweeps` locally", pointing at VERIFICATION §By change. deploy.md's bullets start with "only when `deploy.mjs` is the thing that broke".

Pin first: `tests/unit/rulebook-guards.test.mjs` does not scan this pair. A sentence check that `docs/TESTING.md` does not teach a local `npm run test:sweeps` would.

Risk: low, prose. Collides: none on these files in the earlier PR search.

### 7. "The full command is the pre-push floor"

What/where: `docs/TESTING.md:458` ("the full command is the pre-push floor") against `AGENTS.md:13` (`tooling-fast.mjs --changed --jobs=3 --quiet`, the local floor) and `docs/TESTING.md:181` ("The full `npm run test:tooling-fast` is optional locally"). The retirement regex (`rulebook-guards.test.mjs:96`) matches "full tooling-fast is the pre-push floor", not "the full command is the pre-push floor", which is why the 5-pass run did not catch it.

`docs/VERIFICATION.md:64-72` titles §3 "The pre-push floor", names rule 3 in prose, then the only fenced command is the docs-only pair (`docs-integrity` + `agent-config`). A code change that copies the block skips the floor. The prose-only path is `AGENTS.md:18-19`.

Shape: TESTING.md:458 says the full command is the optional stamp; the floor stays rule 3. VERIFICATION's fence is labeled "docs-only".

Pin first: extend the RETIRED regex with "full command is the pre-push floor", and assert the §3 fence is not the only command under that heading without the words "docs-only".

Risk: low. Collides: none.

### 8. `test-bg.mjs <group>` after group mode was removed

What/where: `docs/DEBUG-HOOKS.md:5578` (`node tools/ci/test-bg.mjs <group>`) and `:4819` (`node tools/ci/test-bg.mjs hooks`) against `tools/ci/test-bg.mjs:278` (`group mode is gone (2026-11-03)`). The replacement in that throw is `--spec tests/specs/<file>.spec.js`, or `remote-group.mjs` for a whole group. `docs/TESTING.md:185` already says a local single spec is Bryce-attended and a whole group is `remote-group.mjs`.

Hurts: an agent runs `test-bg.mjs hooks` or a group name, gets exit 2, and thinks the browser regression ran.

Shape: both DEBUG-HOOKS lines use `--spec` or point at TESTING.md:185. Do not bring group mode back.

Pin first: a docs-integrity grep that `test-bg.mjs` in `docs/DEBUG-HOOKS.md` is only `--spec`, not a bare group.

Risk: low. Collides: none on `docs/DEBUG-HOOKS.md`.

### 9. Camera hook examples use the pre-visor saved slots

What/where: `docs/DEBUG-HOOKS.md:564-567` (`trackside` index 14, `drone` 17, `tv` 18) against `js/agent/apex-cam.js:34-44` (`lsp_definition` `camera` at `js/agent/apex-cam.js:33`: `index` is `G.camMode`, the array index from `findIndex`). `js/camera/mode-switch.js:13-24` places trackside at 13, drone at 16, tv at 17 (19 entries). `toSaved` (`mode-switch.js:33`) still adds 1 at and after the old visor slot for settings; the hook does not. `docs/DEBUG-HOOKS.md:3862` says "any of the 20 `CAM_MODES`".

Hurts: an assertion on `index: 14` for trackside fails. The returned index is 13. Calling `camera(18)` is helmet, not tv.

Shape: the three comments become 13, 16, and 17, and the count becomes 19. Leave `toSaved` alone.

Pin first: a unit that `CAM_MODES.findIndex` for trackside, drone, and tv is 13, 16, 17, and that the DEBUG-HOOKS example block matches.

Risk: low. A saved settings value of 14 is still trackside via `fromSaved`. The hook's `index` field is the other number. Collides: none.

### 10. Smaller, confirmed, not ranked above

- `docs/AGENT-SURFACE.md:32` and `:33` name `orchestrator-brief.md` as the home. The heading is only in `.claude/skills/dispatcher/references/orchestrator-brief.md`. Glob of `docs/orchestrator-brief.md` is empty.
- `docs/TESTING.md:448` points the on-device checklist at `docs/notes/XR-QUEST-ON-DEVICE.md:34`, which still says `npx serve -l 8080 .`. `AGENTS.md:10` says `npx serve` leaks fds. `tools/README.md` documents `serve.mjs` as the replacement. Other `npx serve` lines in dated notes stay historical (`docs/NOTES-INDEX.md`).
- `docs/notes/DECISIONS-2026-10-26.md:26-27` still says any live orchestrator may merge a READY PR, and `:24` names `.claude/rules/fleet-core.md`, which is gone. `AGENTS.md` §Coordination: GitHub lands PRs; the `land` label is the request. Item 1 of that note is already marked retired; items 6–7 are not. Dated ledger, so it sits under the index warning, but a grep still finds a merge grant.

Dropped: `.cursor/rules/apex-shared.mdc:16` `test:tooling-fast` is token hygiene before screenshots. Pre-push on `:10` is `verify-agent`, not that npm script. Not a second floor.

## Tools

`node --test tests/unit/rulebook-guards.test.mjs` → 5 pass, 0 fail (the gaps in rows 2 and 7).

Tools used: lsp 22 · grep 174 · read 195 · subagents 9
