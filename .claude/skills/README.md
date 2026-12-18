# Apex 26 developer skills

Project skills for recurring agent workflows. Each is a `SKILL.md` (auto-matched
from its `description`, or via `/<name>`), grounded in `__apex`,
`tools/track/verify-track.cjs`, and the PR's CI tiers.

**A skill is when/how, not the command.** The CLI lives under `tools/`. Local CLIs and their `apex_*` MCP adapters are
cataloged in the generated tool map; adapter availability depends on the host. Full map (servers, wrap table,
never-wrap): [`docs/AGENT-SURFACE.md`](../../docs/AGENT-SURFACE.md). Verification commands and gate meanings:
[`docs/VERIFICATION.md`](../../docs/VERIFICATION.md).

Descriptions route; this table is a pointer, not a second router. Rules for adding, folding or editing a skill
(descriptions, `paths:`, routing prompts, budgets): skill `agent-config`.

| Skill | One line |
|---|---|
| **agent-config** | editing skills, AGENTS.md, rules, subagents, hooks; the description budgets |
| **agent-view** | reading or driving the game without screenshots (`__apex`, headless laps, track geometry) |
| **ai-racecraft** | AI cars racing wrong (AI pit calls → race-weekend) |
| **asset-pack** | baked PBR materials, MAT layers, GLB models |
| **audio-debug** | silence, engine pitch, sfx, music |
| **career-mode** | DRIVER CAREER / MY TEAM saves, contracts, R&D; the standalone Season screen |
| **challenge** | `/challenge <pr>`: an adversarial read-only review of one PR (user-only) |
| **check** | `/check`: one ≤ 6-line status — PR, CI, gate, live |
| **check-changes** | which tests a change needs, the local floor, background runs, timeouts, a cache bump |
| **code-nav** | a JS symbol through `apex-lsp`, not grep |
| **css-play** | one menu/HUD element's styling, or a CSS restructure |
| **data-hub** | Data Hub tabs and the F1 data feeds |
| **dispatcher** | launching workers: the orchestrator, briefs, waves, fleet retros |
| **f1-animation-cameras** | camera motion and camera lag, replay cameras; game feel: shake, hit-stop, sparks |
| **fleet** | the shared core of launched sessions, plus one page per role (sentinel, shepherd, sync, planner, hunter) |
| **garage-parts-livery** | the GARAGE parts catalog, liveries, car meshes |
| **gardener** | structure cleanup: duplication, coupling, a file to split; a survey files a tracking issue, a picked item becomes one carve PR |
| **handoff** | `/handoff`: a paste-ready cold-start prompt; the cap |
| **input-controls** | steering, touch, gamepad, tilt, assists |
| **js-debugger** | breakpoints, stepping, profiles through the debugger MCP |
| **lighting-tuner** | night/dawn/floodlights, exposure, baking presets |
| **mcp-probe** | poking the live game through the DevTools MCP |
| **multiplayer-debug** | VS FRIEND, pairing, WebRTC, lobby |
| **needs** | `/needs`: every open ask waiting on Bryce, oldest first, link + label or paste (user-only) |
| **new-orch** | `/new-orch`: hand off and start the successor orchestrator seat (user-only) |
| **new-track** | adding a circuit or changing its layout; the TRACK DESIGNER |
| **phone-bridge** | the game on Bryce's phone: live iPhone measurement, or the working tree in phone Chromium |
| **playwright-probe** | batch headless screenshots, evals, profiles, CAR STUDIO; measuring camera lag |
| **pwa-cache-service-worker** | `sw.js`, `version.json`, the PWA manifest, stale shells |
| **race-incidents-control** | debris, flags, VSC, safety car, retirements |
| **race-weekend** | tyres, pit stops, strategy HUD, AI pit calls, quali, weather, sporting rules |
| **renderer-debug** | a wrong or black canvas on TLX/GLX/WGX |
| **ratchet-triage** | a ratchet RAISED/OVER line, `ratchets=FAIL`, or merge-gate ratchet row |
| **pr-ship-debug** | open-pr / gh-body / ready-gate / ship-pr stuck on a Cursor PR |
| **cursor-subagent-play** | Cursor subagent threshold, child brief paste, VERIFIED_PATHS |
| **round** | `round <N> <target>`: N parallel read-only children over named slices, one verified ranked list, then the fix |
| **run-f1-game** | run the game locally and drive it like a player: serve, menu-to-race REPL driver, screenshots |
| **runtime-hunt** | a full session hunting bugs by RUNNING the game: perf/leak loops or scripted play, ranked findings filed as an issue |
| **scenery-dress** | track scenery: props, grandstands, barriers, `scenery(api)` |
| **seat** | `/seat`: set up a new orchestrator seat in order, one line out (user-only) |
| **ship** | `/ship`: push, draft PR, ready, land — a pointer at steward §Open / §Push / §Red / §Land (user-only) |
| **slim-bloat** | files or docs too big: ratchets, dead code in one slice, unused CSS |
| **steward** | you own a PR at any stage: lane, open, push, red, land, after land |
| **survey-track** | a circuit that does not match the real place |
| **survey-ui-matrix** | every screen across sizes, orientations, touch vs mouse |
| **train** | `/train`: the merge train and its blocker in ≤ 6 lines, URL first (user-only) |
| **tune-physics** | the car handles wrong |
| **ui-menu-a11y** | menus, focus, keyboard, screen readers, a cramped phone screen |

**Workflows** (`../workflows/README.md`, run by the `Workflow` tool, listed beside the skills): `code-survey` is the
whole-tree dead code / bugs / performance sweep; `total-audit` is the whole-tree drift and docs-truth audit. Their
single-slice follow-ups go to **slim-bloat**, **gardener** or **runtime-hunt**.

Subagents (`../agents/`) take the noisy jobs a skill hands off; the full table is `../agents/README.md`.
Historical folds: `docs/notes/SKILL-REVIEW-2026-10-28.md` and the 2026-11-03 reset
(`docs/plans/2026-11-03-agent-surface-reset.md` §4.5: the old worker lane skill folded into `steward`; `ship` survives as a thin user-only skill; `worker` is a subagent card; `orchestrate` deleted).

See individual `SKILL.md` files under this directory for full workflows.
