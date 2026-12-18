---
name: survey-track
argument-hint: "<circuit ids…> [target year]"
description: "Use when a circuit doesn't match the real place (wrong corners/elevation, re-survey): accuracy pass vs satellite, photos, onboards or OSM, or a multi-circuit campaign. Not for: new circuit → new-track; props → scenery-dress; geometry readouts → agent-view."
---

# Survey & update a track

Runs in the PARENT (no fork): the parent owns web research, captures, shared engine work and
integration, and spawns ONE **track-surveyor** subagent per circuit. The surveyor edits only that
circuit's pair (`js/circuits/<id>.js`, `js/circuits/scenery/<id>.js`) in its OWN worktree
(`isolation: worktree`, so disjoint circuits run in parallel) and stops at `verify-track`; engine
work and the fleet gate are the parent's, after it returns. ONE circuit and a small fix: the parent
may run the surveyor's steps inline (same pair-only edits, same stop at `verify-track`); spawn when
circuits run in parallel or the diagnosis would flood this context.

## Gotchas

- Probe flags are NOT findings until confirmed off lat 0: `⚠ STEP` / `groundCliffs` at lat 0 fall
  through the ribbon to `floorY` ([loop.md](references/loop.md) §2, "Artefacts").
- `node .claude/skills/survey-track/ground-profile.mjs`, `node tools/track/survey-track.mjs`, `tools/shot/` commands
  without `--vm` and cloudBrowser boot Chromium: PARENT only. A numerical-only output does not make a tool
  browser-free. The browser-free lateral probe is the `node tools/shot/apex-eval.mjs --vm` `groundY` sweep
  ([loop.md](references/loop.md) §2); its terrainY is not yet proven equal to the live one.
- `scratch/` and `artifacts/` are gitignored and absent from the surveyor's worktree: pass the
  evidence packet and captures as ABSOLUTE main-checkout paths.
- The surveyor's worktree starts at your HEAD, and merge-surveyor's scope check diffs from the
  prompt's `Start SHA`. So commit first, then print the prompt and spawn (step 5). A prompt printed
  before the commit carries a stale base, and the check REJECTs your own prerequisite files.
- This skill owns evidence-backed corrections to an EXISTING layout (corners, widths, elevation,
  banking); a new or re-routed layout is **new-track**. A missing baked elevation entry is not a
  flatness verdict; a photograph's perspective does not establish a metre dimension or camber.
- Per-circuit research briefs describe the reference place; verify implementation claims against source.
- **Elevation sign invariant:** no suite catches an inverted profile (a flipped Spa passed 14 suites and
  `verify-track`, #13128 D1). For each named climb or descent in the evidence packet, record the source's
  direction (up/down) beside the measured grade sign at that landmark (skill `agent-view` grade readout, `--vm`);
  a mismatch is a finding, checked before and after the surveyor's edits. A fix that changes a shared invariant
  rather than one pair is re-checked on every roster circuit, never one (#7653).

## Workflow (parent)

1. Read `docs/tracks/<id>.md` (the per-circuit brief: theme, elevation, landmarks-by-lap-position)
   and the source pair. Several circuits: follow [campaign.md](references/campaign.md) instead.
2. Baseline, browser-free (run again after all pair edits):
   ```sh
   node tools/track/audit-circuit.cjs <id> --json                  # every offline check vs its baseline (names: --help)
   node tools/track/audit-circuit.cjs <id> --checks verify,ground  # a subset
   ```
   `ground` covers buried/unsupported props; `float-audit` is props only, so terrain-over-road and
   sunk water still need survey captures. Layout numbers: [loop.md](references/loop.md) §Layout check.
3. Capture: `node tools/track/survey-track.mjs <id> before` (aerial/orbit/EYE; `--oblique` for a
   satellite comparison, [loop.md](references/loop.md) §2). It hard-codes a 1280×720 viewport and
   day/dry (`runSurvey` in its source): other light or weather, and any HUD or driver-view capture
   at 852×393 landscape, is a **playwright-probe** `tools/shot/shot.mjs` frame.
4. Build the evidence packet (the delegation prompt cites it): research dated satellite/OSM/
   official-map/onboard sources (WebSearch/WebFetch; cite URLs, year, uncertainty; separate source
   claims from measurements) and fill [evidence-template.json](references/evidence-template.json)
   into `scratch/survey-track/<id>/evidence.json` (`node tools/track/survey-packet.mjs <id> --init` scaffolds it;
   `--baseline` then fills the VM-measured baseline fields, about 5 s, no browser, and names the
   fields no CLI measures).
5. Commit prerequisites (do not push). Then `node tools/track/survey-packet.mjs <id> --prompt --year <y> --goal "<…>"`
   prints the filled [delegation.md](references/delegation.md) prompt. Its `Start SHA` is HEAD, and it
   refuses uncommitted tracked changes; re-print after any later commit. Spawn one `track-surveyor`
   with it (it passes the packet and `scratch/captures/survey-track/<id>/` as absolute main-checkout
   paths). Surveyor: follow `.claude/agents/track-surveyor.md`; its steps are the contract, not restated here.
6. Hand-back (below), then `node tools/track/survey-track.mjs <id> after` with the same framings, then
   [loop.md](references/loop.md) §6. Pick test groups with **check-changes**; commit, push, draft PR
   and CI watch go through **steward**.
7. Update `docs/tracks/<id>.md` from the surveyor's report; publish evidence per
   [publishing.md](references/publishing.md).

## Hand-back

The surveyor's edits are on its worktree branch, not in this checkout. Its report names the branch
and path. Per surveyor, in turn, from the parent checkout:
`node tools/track/merge-surveyor.mjs <id> <base> <surveyor-branch>` (`<base>` = the delegation
prompt's `Start SHA`; `--dry-run` prints the plan). It runs the scope check (`node tools/track/surveyor-scope.mjs`),
`git merge --no-ff`, `verify-track <id>` and `git worktree remove`, stopping at the first red. A
scope `REJECT` lists files outside the pair plus `scratch/`/`artifacts/`: reject them and say so
(the edit hook cannot bind the circuit id).

A campaign merges the branches one at a time in that loop (disjoint pairs do not conflict). After
the last merge (one circuit or a campaign) the PARENT runs the gate.

## References

- [references/loop.md](references/loop.md) — read when reading a probe table, checking layout
  numbers without a browser, editing terrain `def` flags, or running the PARENT survey, re-survey
  and test/ship steps.
- [references/delegation.md](references/delegation.md) — read when spawning a track-surveyor (the
  prompt to fill).
- [references/evidence-template.json](references/evidence-template.json) — read when building a
  circuit's evidence packet.
- [references/campaign.md](references/campaign.md) — read when the request names several circuits
  or a reusable realism campaign.
- [references/campaign-workflow.md](references/campaign-workflow.md) — read during a campaign for
  research, ownership, budgets and acceptance.
- [references/publishing.md](references/publishing.md) — read when writing the parent brief,
  publishing captures, batching more than 3 shots, or when apex-tools MCP is down.
- [playwright-probe recipes §Galleries and image budget](../playwright-probe/references/recipes.md#galleries-and-image-budget)
  — read before attaching a gallery of images.
- [agent-view track-geometry](../agent-view/references/track-geometry.md) — read for deeper
  geometry hooks (`groundY`, corners, grade).
- [check-changes bump](../check-changes/references/bump.md) — read after any `js/*`/`css/*` edit.

Editing this skill's scripts (`survey-packet`, `merge-surveyor`, `surveyor-scope`): run
`node --test tests/unit/survey-packet.test.mjs tests/unit/merge-surveyor.test.mjs`.
