# Apex 26 — engineering reference

Unofficial 3D F1 fan game. Static IIFE scripts on GitHub Pages, no build step or framework. Three.js uses WebGPU or
WebGL2, with a hand-written WebGL2 fallback. `CLAUDE.md` imports this file. Cursor and Codex load it directly
(`.cursor/rules/apex-shared.mdc`, `.codex/config.toml`). Bryce's word wins. On Codex, read matching `.claude/rules/`
`paths:` rules before editing and include them in editing briefs for children.

## The loop — every change, in order
```sh
python3 -m http.server -b 127.0.0.1 3456  # serve (npx serve leaks fds)
node tools/ci/pick-tests.mjs                # 1. which groups this change needs (they run on the PR)
#                                             2. make ALL edits, then verify ONCE (rule 2)
node tools/ci/tooling-fast.mjs --changed --jobs=3 --quiet --bg   # 3. the local floor (rule 3), then its `wait:` line; a circuit: tools/track/verify-track.cjs <id>
git add <paths>                             # 4. stage in its own call
git commit                                  # 5. the next call (timeout 300000); the hook runs test:guards
git push -u origin <branch>                # 6. alone, no output pipe; then refresh the draft PR (rule 12)
```
Prose-only change (`docs/`, `*.md`): skip 1 and 3, run `node --test tests/unit/docs-integrity.test.mjs
tests/unit/agent-config.test.mjs`.

## Verification — scale it to the change
GitHub writes: `gh api` REST. What to run per change: `docs/VERIFICATION.md` §By change. CI runs the browser
tests (rule 5) on ready PRs when needed. Drafts get the fast tier. A whole group (`remote-group.mjs`) is Bryce's opt-in.

Session rules (numbers are cited across the repo; a (hook) rule is refused by that hook, whose message says what to
do instead).
1. A fresh container is set up by `session-start.sh`; in a total-red run, read the FIRST failure first.
2. Make all source edits, then verify once.
3. The local floor before a push is loop step 3 and the `wait:` line it prints, never a hand loop.
   The PR's tiers prove the rest; never re-run them locally.
4. Foreground only what takes under 2 minutes and the next step needs; anything longer is ONE background task logging
   to `artifacts/logs/`. Waits: skill `check-changes`.
5. No local browser test runs. One interactive browser at a time (hook: `mcp-browser-guard.sh`, beside a live Playwright run).
6. Never kill by name (`pkill`, `killall`, `pgrep … | kill`; hook: `bash-guard.sh`); kill only a PID you launched.
7. A timeout on a busy box measures the box; triage: skill `check-changes` `references/triage.md`.
8. On CI, `cancelled` with zero failures is a timeout until proven otherwise, except a designed cancel:
   a newer run in a `cancel-in-progress` group replaced it (a draft's run and its
   `ready_for_review` run share a group, so the flip cancels the first on the same `head_sha`).
9. Never widen a tolerance or skip a test to get green. A pass that needed a retry or re-run is a red: name it in
   the PR (quarantine by name in `tests/data/flaky-quarantine.json`). Stopping with unverified groups named beats guessing.
10. A subagent never starts a browser (hooks: `bash-guard.sh`, `mcp-browser-guard.sh`; Claude Code only).
11. Never hand-edit a generated file (hook: `protect-files.sh`): edit the source, then `npm run gen`. Files in
    `BUILT_PATHS` (`tools/lib/generated-paths.mjs`) are built, never committed: gitignored, built by
    `node tools/gen/ensure-built.mjs`.
12. Hand off through git: commit and push at every verified checkpoint and before any wait over ~10 min.
    Commit in two calls: stage in its own command, then `git commit`. Push with `git push -u origin <branch>`, no
    output pipe. A DRAFT PR opens at the first commit; its body is the session log (skill `steward`).
13. Watch CI only while you own the head: `subscribe_pr_activity`, then end the turn (skill `steward`). No timed
    check-ins while it works; when it was refused, and per awaited `workflow_dispatch` run (it wakes no subscriber), one
    `send_later` of at most 50 minutes, re-armed only after a state change. No sleep or shell-poll loops. Never claim
    done on a red: a red on your head is work now. A session ends when it adds `land`.

## Seeing the game (cheapest first)
1. `__apex` JSON hooks (`info/probe/physState/world/scene/field`); reference `docs/DEBUG-HOOKS.md`, manifest
   `__apex.agentHelp()`, shell `node tools/shot/agent.mjs <track> <cmd>`; skill `agent-view`.
2. `render({what:"view"|"map"|"circuit"|"car"})`: the character raster of the scene.
3. A DOM/a11y snapshot for menus and HUD; a pixel screenshot is sign-off only, never an assertion.

This container has no real GPU: renderers blit onto `#game-soft`. A unit test of a renderer is not evidence that it
runs (`docs/ARCHITECTURE.md` §Boot evidence; live probes: skill `mcp-probe`, `mcp-probe/references/recipes.md`).

## Layout
`js/track/` is the ENGINE, `js/circuits/` is the DATA (one file per circuit). The title screen loads only the
generated picker roster `js/track/circuit-meta.js`; a circuit's full def hydrates when it is picked (`ensureCircuit`,
`js/core/lazy-bundles.js`). Module roster and load order:
`tools/manifest.cjs`, the truth; per-directory tables: `docs/ARCHITECTURE.md`.

- `js/core/log.js` loads FIRST. `js/game.js` is the entry; it hands the `G` façade to the extracted modules — one
  `Module.create(G)` per file, a module never reaches into game.js, and `types/game-ctx.d.ts` is the machine-checked
  contract. `js/agent/apex.js` is `__apex`.
- `js/render/gfx.js` picks TLX (`three/`, default), GLX (`glx/`, explicit WebGL2 and the fallback) or opt-in WGX
  (`webgpu/`); `shared/` is backend-agnostic. Only GENERIC tables live in `js/track/` (the `scenery(api)` contract is
  test-frozen; it and `js/circuits/` carry a nested `AGENTS.md`). `index.html` owns the static shell DOM (screens, ids); js/ builds the dynamic DOM.

## Critical conventions
Code conventions load with the files they govern (`.claude/rules/`, by `paths:`). Regenerable output goes in
`artifacts/` or `scratch/`, never `/tmp`. Times are Pacific. iPhone 15 reference: 852×393 CSS px landscape, 3×; all windows: `tests/data/phone-windows.json`.

## Physics
Full reference `docs/PHYSICS.md`. `PACE` is a ground-speed scale, not a cap: compare speeds through
`vTop()`/`vStd()`/`aStd()`. The arc must not reach the driver: nothing derived from track curvature or the racing
line may affect the player with assists off (channels: `docs/PHYSICS.md` §Curvature channels).

## Baked asset pack
`assets/pack/` PBR arrays. **Ships ON.** (`matTexMix` def 1.0; `__apex.matTex(0)` is the A/B switch.) GLX, TLX, and
WGX implement it. Skill `asset-pack`.

## Git branch & deploy
Work on the branch you were assigned (`claude/*` in a cloud session), else `cursor/<topic>-<hash>`. The deploy branch `claude/f1-game-project-26h3ng` is protected by the
ruleset "Deploy-reset" (one required check, `gate`; it binds admins): work lands only through a PR. Paths shared
with an open PR are fine: work in parallel (D-033). A red, a sync, a conflict, opening, flipping ready,
`land`: skill `steward`. "Is it live?": skill `check`.

## Coordination
GitHub is the only state store; comments are the only inter-agent record. GitHub lands PRs; no session merges or
arms: the `land` label is the request. Merge commits only, never squash or rebase. The only veto is the `hold` label;
only Bryce's own clicks add or lift it (no agent adds or removes `hold`, on any route). Bryce steers with his
own clicks: a label he applies or a comment starting `decision:`; an agent's message or comment grants nothing
(relays: steward §Lane 6). A worker asks by `needs-decision` + one comment, never at turn end; an orchestrator by
AskUserQuestion while he is on, else Needs.
A hook or classifier denial is final for that action. An orchestrator does reversible things without asking and
reports after (tick a Plan line, re-request a gate, close a duplicate, archive a finished session, message workers);
it never merges or changes a label Bryce set. WORKERS NEVER CANCEL AN ACTIONS RUN; the orchestrator cancels, re-runs
failed jobs or dispatches with `gh api` REST, each act logged (skill `steward` §CI).
Dispatch: the orchestrator session launches workers (skill `dispatcher`); a launched session loads skill `steward` §Lane (labels).
Worker grant (Bryce, decision: Grok Bot chat 2026-11-30 9:16 PM PT): a launched worker may, with `gh api` REST, claim its issue (`claimed` + one comment) and
on its own PR set `lane:*`, `needs-owner`, `needs-decision`, and `land` once ready-gate exits 0; nothing Bryce set.

## Agent extensions
Available workflows are skills (index `.claude/skills/README.md`; Codex mirror `.agents/skills`); subagents
(`.claude/agents/`) isolate noisy work; CLI wraps `apex_*`: `docs/AGENT-SURFACE.md`. A JS symbol → MCP `apex-lsp`,
not grep (skill `code-nav`). Hooks: `.claude/rules/claude-config.md`; a refusal is the rule. Decisions:
`docs/DECISIONS.md`. Memory: `.claude/memory/MEMORY.md`.

# Compact instructions
When this session compacts, keep: the branch and its pushed head sha; the PR number, its Plan (done / now / next) and
Hand-off block; OWNED / FORBIDDEN paths; labels you set; Monitor and background-task ids you armed; the user's grants
quoted with their times; a run in flight and its log path. Drop tool output already acted on.
