# Apex 26 developer skills

Project skills for recurring agent workflows. Each is a `SKILL.md` (auto-matched
from its `description`, or via `/<name>`), grounded in `__apex`,
`tools/track/verify-track.cjs`, and the PR's CI tiers.

**A skill is when/how, not the command.** The CLI lives under `tools/`. Local CLIs and their `apex_*` MCP adapters are
cataloged in the generated tool map; adapter availability depends on the host. Full map (servers, wrap table,
never-wrap): [`docs/AGENT-SURFACE.md`](../../docs/AGENT-SURFACE.md).

Descriptions say **when** to load the skill (the description is what a host routes on; the table below is a
pointer, not a second router); bodies carry the workflow and `references/` carry the detail. Current verification
commands and gate meanings live in [`docs/VERIFICATION.md`](../../docs/VERIFICATION.md), so skill text links there
instead of restating the ladder. Long references start with a contents index. No skill carries `paths:`: a path-gated skill
is not offered in a fresh session, so routes to it break; file-scoped text goes in `.claude/rules/`. Routing is checked by `tests/unit/skill-descriptions.test.mjs` against
`tests/data/skill-routing/phone.json` (three prompts in Bryce's register plus one near-miss per skill).

**A merge is only correct when the hub's `description` absorbs the trigger words.** That is what a host
auto-selects on, so a fold that leaves the vocabulary behind makes the workflow unreachable.

| Skill | One line |
|---|---|
| **agent-config** | editing skills, AGENTS.md, rules, subagents, hooks; the description budgets |
| **agent-view** | reading or driving the game without screenshots (`__apex`, headless laps, track geometry) |
| **ai-racecraft** | AI cars racing wrong (`js/physics/ai-*.js`) |
| **asset-pack** | baked PBR materials, MAT layers, GLB models |
| **audio-debug** | silence, engine pitch, sfx, music |
| **career-mode** | DRIVER CAREER / MY TEAM saves, contracts, R&D; the standalone Season screen (`references/season-screen.md`) |
| **challenge** | `/challenge <pr>`: an adversarial read-only review of one PR (user-only) |
| **check** | `/check`: one ≤ 6-line status — PR, CI, gate, live |
| **check-changes** | which tests a change needs, the local floor, background runs, timeouts |
| **code-nav** | a JS symbol through `apex-lsp`, not grep |
| **css-play** | one menu/HUD element's styling, or a CSS restructure (`css/**`) |
| **data-hub** | Data Hub tabs and the F1 data feeds |
| **dispatcher** | how workers get launched: the orchestrator session, `create_session` briefs, `ready-sweep.mjs`, the Board; when a role is a session or a subagent; a fleet retro's numbers (`references/retro.md`, `retro-stats.mjs`) |
| **f1-animation-cameras** | camera and animation motion, replay cameras; game feel: shake, hit-stop, sparks, haptics without changing physics (`references/game-feel.md`) |
| **fleet** | the shared core of every launched session (session names, report lines, asks, OWNED, compaction) plus one page per role: PR sentinel, PR shepherd, sync, planner, hunter (`references/<role>.md`; agent twins `sentinel-pass`, `shepherd-pass`) |
| **garage-parts-livery** | the GARAGE parts catalog, liveries, car meshes |
| **gardener** | structure cleanup: duplication, coupling, a file to split; a survey files a tracking issue, a picked item becomes one carve PR |
| **handoff** | `/handoff`: a paste-ready cold-start prompt; the cap |
| **input-controls** | steering, touch, gamepad, tilt, assists |
| **js-debugger** | breakpoints, stepping, profiles through the debugger MCP |
| **lighting-tuner** | night/dawn/floodlights, exposure, baking presets |
| **mcp-probe** | poking the live game through the DevTools MCP |
| **multiplayer-debug** | VS FRIEND, pairing, WebRTC, lobby |
| **new-track** | adding a circuit or changing its layout (`js/circuits/**`); the TRACK DESIGNER |
| **phone-bridge** | the game on Bryce's phone: live iPhone measurement through the issue bridge; playing the working tree from a phone through the Grok connector (`references/phone-browser.md`) |
| **playwright-probe** | batch headless screenshots, evals, profiles, CAR STUDIO |
| **pwa-cache-service-worker** | `sw.js`, `version.json`, the PWA manifest, stale shells |
| **race-incidents-control** | debris, flags, VSC, safety car, retirements |
| **race-weekend** | tyres, pit stops, strategy HUD, quali, weather, sporting rules |
| **renderer-debug** | a wrong or black canvas on TLX/GLX/WGX (`js/render/**`) |
| **run-f1-game** | run the game locally and drive it like a player: serve, menu-to-race REPL driver, screenshots |
| **runtime-hunt** | a full session hunting bugs by RUNNING the game: perf/leak loops or scripted play, ranked note |
| **scenery-dress** | track scenery: props, grandstands, barriers, `scenery(api)` |
| **ship** | `/ship`: push, draft PR, ready, land — a pointer at steward §Open / §Land (user-only) |
| **slim-bloat** | files or docs too big: ratchets, dead code, unused CSS |
| **steward** | you own a PR at any stage: lane, open, push, red, land, after land |
| **survey-track** | a circuit that does not match the real place |
| **survey-ui-matrix** | every screen across sizes, orientations, touch vs mouse |
| **tune-physics** | the car handles wrong (`js/physics/**`) |
| **ui-menu-a11y** | menus, focus, keyboard, screen readers, a cramped phone screen (`css/**`) |

The committed shell reads `?v=dev` on every tag and the deploy stamps content
hashes while staging: nothing to bump after a `js/`/`css/` edit; after a
`tools/manifest.cjs` change run `node tools/gen/gen-shell.mjs` (check-changes
`references/bump.md`).

Subagents (`../agents/`) take the noisy jobs a skill hands off: **verify-agent**
(a read-only `verify-change --fast` verdict; `--base <ref>` answers "was it
already red?"), **ci-red-triage** (a red ci.yml / pages.yml run: which test, assertion, lane; was the base already
red), **deploy-research** (public web / live `version.json`), **track-surveyor** (one circuit's def + scenery pair),
**physics-contract-auditor** (curvature columns), **surface-reviewer** (cross-file claims of the agent surface),
**Explore** (read-only search), **prior-art-scout** → **code-hunter** → **finding-verifier** (a hunt), **pr-reviewer** (an advisory
read of a code PR before the ready flip) and **worker** (one
scoped change in its own worktree); the full table is `../agents/README.md`.
Historical folds: `docs/notes/SKILL-REVIEW-2026-10-28.md` and the 2026-11-03 reset
(`docs/plans/2026-11-03-agent-surface-reset.md` §4.5: the old worker lane skill folded into `steward`; `ship` survives as a thin user-only skill; `worker` is a subagent card; `orchestrate` deleted).

See individual `SKILL.md` files under this directory for full workflows.
