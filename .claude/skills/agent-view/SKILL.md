---
name: agent-view
description: "Use when reading or driving the game without screenshots: __apex hooks (world, field), headless laps, telemetry, grip, gaps, sector times, track geometry (corners, grade, curvature, map, wallStats, groundY, scan, terrain-over-road). Not fixing geometry → new-track; AI → ai-racecraft; handling → tune-physics."
---

# Agent view — perceive and drive the game as text

Use `node tools/shot/agent.mjs help <hook>` for static hook help, or
`node tools/shot/agent.mjs <track> help --vm` for the VM manifest without Chromium.
Numeric one-offs can use `node tools/shot/agent.mjs monza world --vm --detail brief`;
the VM has no last-drawn frame, so raster/camera evidence still needs a browser.
**Geometry, no browser (one command):** the corner list is `trackInfo({what:'corners'})`
(curated FIA apexes, `source` says so; overlapping same-direction turns merge into one row
labelled like `T1-T2`, so the official COUNT is `info().turns`, not the row count); `corners()` is curvature PEAKS,
more than the official count, never "the corner list". Grade is `trackProfile(n).slope` (n caps at 1000; formula:
track-geometry.md §Whole-lap recipe); `trackInfo({what:'profile'})` / CLI `track --what profile`
is sampled `y`/`widthM`/`radiusM` with NO slope.
`node tools/shot/apex-eval.mjs spa "({c:a.trackInfo({what:'corners'}), t:a.info().turns})" --raw --vm`
(`--vm`: one Node VM boot, no Chromium, `race()` staged; `--raw` for full arrays; runs in a subagent too.)
**Steepest grade + worst terrain-over-road (one command):** `node tools/track/lap-grade.cjs <id> --json` (VM; lats
-hw/0/+hw unless `--lats m,…`); its `overRoad` samples only those few lines (null where no terrain is sampled),
so "poking through anywhere" also takes the mesh check
`APEX_CIRCUITS=<id> TERRAIN_OVER_ROAD_TABLE=1 node --test tests/unit/terrain-over-road-fleet.test.mjs`.
Both clean rules out geometry, not a render artefact (z-fight, shadow, LOD) someone saw: that is renderer-debug.
**Headless lap + sector times (one command, Node VM, runs in a subagent):** `node tools/shot/policy-run.mjs monza
--laps 1 --json` → `best`, `lapsDone`, `cuts`, `sectors` (`sectorState()`: `last`/`bests`/`fieldBest`, the AI field's
best); `--seconds` caps SIM time and defaults to fit the laps asked for. It is the policy driving under its speed cap,
not the player, so it runs far off `fieldBest`: compare policy laps with each other (same seed and cap), never with the
field. `cuts` (the game's track-limit penalties) 0 makes the lap valid; `offTrackEntries` is the runner's own tally.
MCP form of the other VM reads: `./tools/mcp/apex-tools-mcp.sh call apex_agent
'{"track":"monza","command":"world","vm":true}'`. Full surface catalog, staging, and
driving policy → [references/surface.md](references/surface.md).

## First loop

1. Choose the staged shell `node tools/shot/agent.mjs <track> <tool> [flags]` or
   in-page `window.__apex.<tool>(...)`; read `agentHelp()` + `objective()` once.
2. Read `world({detail:"drive"})`, decide, then `act`/`rollout` and check `terminal()`.
3. Pin `seed(n)` before `race()` in an in-page A/B (seeding after it does nothing; surface.md §Determinism).
   The CLI's `--seed <uint32>` applies on the browser and `--vm` routes (default 1); a custom VM batch passes
   `createGame({search:"?seed=42"})`.
4. Handle `{ok:false, error, message, fix}`. Empty `scene()` while props build and
   stale `render({what:"view"})` under headless are quiet exceptions: stage first.

**Entry routes** (cost differs — details in surface.md): CLI VM or browser boot,
`node tools/shot/apex-eval.mjs` multi-call one boot, or live `page.evaluate` after staging
(`race` → `go` → `jump` + frames). Browser boots are serialized by AGENTS.md rules 5 and 10; use the Node VM for numeric batches.
In a subagent the VM routes run (`node tools/shot/agent.mjs … --vm`, `node tools/shot/apex-eval.mjs … --vm`, `apex_eval {vm:true}`, `apex_agent {vm:true}`);
a browser form is refused (`launchChromium` throws under `APEX_SUBAGENT`; mcp-browser-guard refuses
`apex_agent` without `vm:true` and `apex_eval` without `vm:true`). No VM route for it: a `scratch/`
`createGame` script (track-geometry.md §Whole-lap recipe) or report the probe unverified.

**Vocab:** `frac` = lap 0→1; `s` = metres along centreline; `lateralM` = +right.

## Reference

- `node tools/shot/agent.mjs help <hook>` (signature, options) or `<track> help --vm` / `__apex.agentHelp()` — the
  live manifest, including the `fields` glossary and the `read`/`control` sections (raw hooks, drive/stage verbs).
- Typed-error detail only: `docs/DEBUG-HOOKS.md` §Agent world view (`#agent-world-view`, a ~6k-line file: jump
  to the heading, do not read it whole).
- Tests (browser specs run on CI only, AGENTS.md rule 5): `agent-view.spec.js`, `agent-drive-bench.spec.js`
  (group `hooks`), `agent-determinism.spec.js` (group `ui`); `node tools/ci/pick-tests.mjs` names the groups per diff.
- Seeded replay field diff (VM): `node tools/check/episode-diff.mjs`
- After editing this skill or its CLIs: `node --test tests/unit/agent-view-vm.test.mjs tests/unit/policy-run.test.mjs
  tests/unit/lap-grade.test.mjs tests/unit/skill-progressive.test.mjs`

## Load on demand

- Driving a lap, writing a policy, seeding, staging, a typed error → [references/surface.md](references/surface.md)
- Telemetry, sector times, the headless `reset`/`act` loop → [references/state.md](references/state.md)
- Corners, grade, wallStats, groundY → [references/track-geometry.md](references/track-geometry.md);
  comparing circuits or a street-width audit → [references/debug-tracks-sweeps.md](references/debug-tracks-sweeps.md)

Read-only (a finding such as `groundY().overRoad > 0` is fixed elsewhere): **new-track** (circuit def),
**survey-track** (grounding pass), **tune-physics** (grip, pace), **mcp-probe** (live canvas).
