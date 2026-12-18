# Pre-push guards and how to read a failure

Load this before a push, or when a spec fails and you need to decide stale
expectation vs real regression.

## Session CLIs (read-only)

- **boot-pack** — `node tools/ci/boot-pack.mjs --issue <n> [--pr <p>] [--json]` once after claim or adopt:
  tip, tree, claims, optional PR row, `pick-tests` preview, skill hints.
- **ratchet-explain** — `node tools/ci/ratchet-explain.mjs [--changed] [--json]` before the first push when
  counted trees may move: deltas vs merge-base, `CEILING-HISTORY` need, carve candidates (never edits ratchets).
- **verify-paths** — `node tools/ci/verify-paths.mjs <path>…` or `--scripts` when a brief cites paths: OK/MISSING,
  `path:line`, eager `index.html` script index.

## Code guards (apply the checks selected for the changed paths)

For prose-only changes, use the "docs or skills only" row of `docs/VERIFICATION.md` §By change;
generated readers and executable changes follow the code gates below.

1. **Build guard for any track touched** — must print `OK <id>: ...`
   (`FAIL <id>: <msg>` means the game would strand on the menu):
   ```sh
   node tools/track/verify-track.cjs <id>
   node tools/track/verify-track.cjs --all    # js/track/* engine edits
   ```
   `tools/ci/verify-change.mjs` already runs this inline when the plan names a
   circuit.

2. **`js/track/scenery/graph.js` edited? Also run scene-graph parity.**
   `pick-tests.mjs` does **not** route to it — this is the one source
   directory whose correctness check lives entirely outside the
   `test:<group>` map:
   ```sh
   node tools/track/graph-parity.cjs --all
   BASE=<pre-change-ref> node tools/track/graph-parity.cjs --all
   ```
   Builds each track twice (baseline ref + working tree) and diffs emitted
   prop geometry vertex for vertex. `verify-change` runs this inline when
   `graph.js` is in the plan.

3. **Shell / cache bust (no numeric bump).** What to run per edit, and what never to hand-edit:
   [`bump.md`](bump.md).

4. **Structural guards (local edit loop)** — workers run the change-aware slice,
   not the full suite in the foreground:
   The command is AGENTS.md loop step 3 (rule 3; background, `--jobs=3`, rule 4); the PR's CI tiers run the full ladder.
   Docs/skills/tools edits: `--changed` selects the docs-integrity family.
   Smoke + load order when you touched `index.html` or `tools/manifest.cjs`: the `smoke` group runs on the
   pushed PR (its ready tier; a whole-group dispatch is Bryce's opt-in).
   `test:tooling` also runs the slow full-fleet sweeps — reserve that for
   geometry pushes.

5. **A retired rule leaves no constant behind.** When AGENTS.md retires a rule,
   grep `tools/` and `.claude/hooks/` for its constant in the same PR (the
   ready-PR cap retired 2026-10-16 still ran as 3 in `ready-full-cap.mjs`, deleted
   since in #3013, and sessions obeyed it).

## Reading failures

When a spec fails, first decide **stale expectation vs real regression**:
read the `__apex` hook values the test asserts on (`physState()`, `obs()`,
`wallStats()`, `groundY()`) and check whether the assertion still matches
the intended design. Magnitude-threshold specs and the legacy
`tests/manual/blank-scan.spec.js` / pixel soft-asserts in `tracks-visual`
drift; geometry/behaviour hooks are ground truth. Do not "fix" code to
satisfy a threshold that itself went stale.

A timeout on a busy box measures the machine, not the code — read the shard
log before believing it (a whole-group re-run is Bryce's opt-in): [`triage.md`](triage.md).

## Push

Push your assigned branch, never the deploy branch `claude/f1-game-project-26h3ng` (refused; AGENTS.md §Git branch &
deploy). Clear the local floor (rule 3) first, then loop steps 4-6.

## Coverage and structured results

A plan/selector must account for every requested material path: requested,
claimed and unclaimed paths remain visible in JSON. Mixed claimed/unclaimed
changes require the explicit fallback; selecting one known group does not
establish coverage for the rest. Skill/instruction Markdown has its own route.
Unknown flags and missing values fail before work; positional paths are explicit.
For experiment tools inspect `performed`, `notRun`, failures and positive
selected counts. MCP transport success is independent of domain verification.
