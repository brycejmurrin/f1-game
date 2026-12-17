---
name: check-changes
description: "Use when asked did I break anything, a test fails again locally or only sometimes (flaky, intermittent), which tests a change needs, pre-push checks, a cache bump, a Playwright timeout or a background run. Not for: a red PR or landing → steward."
---

# Validate changes before committing/pushing

The canonical command meanings and ladder are in
[`docs/VERIFICATION.md`](../../../docs/VERIFICATION.md). This skill adds the
failure triage and tool-routing details; it does not redefine the ladder.

Before fixing a known-class defect, grep [`docs/notes/DEFECT-LEDGER.md`](../../../docs/notes/DEFECT-LEDGER.md) for its scope; moving a browser spec onto the node gate (a VM twin) → [`references/vm-twin.md`](references/vm-twin.md).

## This tree, right now

Live selection, run when the skill loads (Claude Code expands the line; Cursor and
Codex run the command by hand — it is `pick-tests`, 0.1 s, read-only):

!`node tools/ci/pick-tests.mjs 2>&1 | head -24`

That line reads this checkout's diff against the deploy branch. When the user names files, or the edit is not in this
tree yet, pass them: `node tools/ci/pick-tests.mjs <path…>`.

## "Did I break anything?"

Answer in this order, and say which steps actually ran:

1. **What it needs:** `node tools/ci/pick-tests.mjs <the changed paths>` lists the groups.
2. **Already red?** `node tools/ci/deploy.mjs --train`: a red already on the deploy branch is not the user's (the **Already red?** bullet below).
3. **The floor** (loop step 3) on the edit itself. It reads the working tree, so it needs the edit present: positional
   arguments are test files, not source paths to imagine. Until it has run on the edit, the verdict is *unknown*.
4. **What stays unproven locally:** the browser groups `pick-tests` named run on the PR (rule 5). A CSS-only change gets
   only static checks locally (`css-vars-defined` and kin): how it looks shows only in `baseline` (skill `survey-ui-matrix`).


## Prerequisites

For prose-only edits, take the [canonical docs/skill fast path](../../../docs/VERIFICATION.md#by-change)
before choosing the code gate below. Generated documentation is not prose-only;
agent-surface edits also run the focused `agent-config` checks.

`--fast` needs only Node modules; interactive browser pokes need the headless shell.
The SessionStart hook installs both (AGENTS.md §Verification 1); the manual
fallback is `bash tools/env/cloud-agent-install.sh`.

## The minimum before a push (one floor)

The floor is AGENTS.md rule 3 (its one home; the command and the circuit case live there): loop step 3's
`tooling-fast --changed ... --await`, one background call that prints the verdict.
`verify-change.mjs --fast --json` wraps the same floor plus verify-track, graph-parity and bump-cache in one JSON
verdict (agent `verify-agent`); it is not a second floor. On a clean tree (no changed files), `--fast --json` exits **2** with verdict `nothing-ran` — expected, not a failure.

The PR's tiers run the rest of the ladder (drafts get the fast tier and ready PRs get browser checks when their diff needs them); name
the groups `pick-tests` lists as not-run in the PR; a whole group (`remote-group.mjs`) is Bryce's opt-in
(`docs/VERIFICATION.md` §By change). No local browser run (rule 5).

```sh
node tools/ci/verify-change.mjs --plan       # what this change needs (JSON); explicit paths override the diff: --plan js/circuits/monza.js .claude/skills/x/SKILL.md
```

A few named unit files: `tooling-fast <file…> --quiet`, not a `node --test | grep` loop ([`docs/VERIFICATION.md`](../../../docs/VERIFICATION.md) §2). One file alone takes the same form: `tooling-fast tests/unit/<file>.test.mjs --quiet`. A bare `node --test` on Node 22 can hang on its stream parser (`tools/ci/tooling-fast.mjs`, `--test-isolation=none`); package.json has no `test:unit` script.

Waiting on a long run (rule 4):

- **Never sleep on your own task:** a background task re-invokes you when it exits, so end the turn; `sleep N; cat`
  or `tail` of its `.output` or log only costs a refusal (about 22 in one window; a floor wait's median is 6 min, retro
  #13082 follow-up §1).

- **The floor:** loop step 3 (`--await`) blocks and prints the verdict and FAIL lines itself, so add no `--last`,
  `| tail` or `| grep`, and never pgrep or tail a task `.output`. `tooling-fast --last` only re-reads a floor log you
  did not wait on (exit 0/1, 2 no log, 3 running); `--bg` detaches and prints a `wait-for` line to arm.
- **Any other log:** `node tools/ci/wait-for.mjs --background --timeout 45 --log-matches <log> '^= '` as the task or
  the `Monitor` command (`--timeout` is minutes; `--print-tail <n>` prints the last lines). It ends at the verdict.
  A Cursor worker drops `--background` and runs it in the foreground with `--timeout 9` (exit 124: run once more,
  then report). A bare `tail -f` pipe cannot end and wakes you for nothing.
- **The PR body's lines:** `node tools/ci/check-state.mjs` prints the `floor:` line (from
  `artifacts/logs/floor-<branch>.log`; a stale one says so) and the `not run:` browser groups.
- **The verdict** is the log's closing `= …` line (`= tooling-fast passed|failed (<n> files, <m> failed)`; a
  `test-bg` log's `= bg exit N`), never the process table.
An edit made while a floor runs waits: never restart the floor; let it reach its verdict, then run
`tooling-fast --changed` once for the new edits (rule 2). A UI or browser tool's exit 75 means deferred, not failed:
a floor or a browser run holds the box; wait for that `wait:` line, then retry once.

The commit hook guards Cursor and Codex commits too (AGENTS.md §Agent extensions; two calls: rule 12).

- **Already red?** `node tools/ci/deploy.mjs --train` prints the deploy branch's last ci /
  pages / nightly conclusions; agent `verify-agent` (a subagent, not a CLI) with `--base <ref>` in its brief answers `DELTA: same-red |
  new-on-session | already-red-on-ref`; a red you did not cause → skill `steward` §Red.
  A baseline comparison with no selected checks or unread results is unknown;
  both scoped runs green means no red, not a pre-existing failure.
- **Which groups, in what order?** `--plan`'s `batches` are `pick-tests`' groups minus the node floor
  (`tooling-fast` moves to `fast`, loop step 3). The PR's own CI runs the batches; `check-state.mjs` names their
  browser groups as not run. An engine / `js/game.js` edit: [`references/engine-physics.md`](references/engine-physics.md).

Full wrap map (every `apex_*`, never-wrap): `docs/AGENT-SURFACE.md`.

## A test fails twice

The same test file red after your own edit: read the FIRST failure (AGENTS.md rule 1) and check the brief's OWNED tests and FORBIDDEN list. A failure like `X is not defined`
in a test that loads production files through a VM loader means the loader's stub list is missing the new global
([`references/triage.md`](references/triage.md) §X is not defined). Third red run of the
same file: STOP. Do not edit production code to silence a test the brief forbids (rule 9). Push what is verified, list the test, its
assertion line and the loader under **Not run**, write `next: BLOCKED — <test>` in the Hand-off and end.

## A test fails only sometimes

A unit file that is red on some local runs and green on others:

1. Ask for, or capture, the FIRST `not ok` block and `node --version`; a hang with no `not ok` is the Node 22 parser
   (above), not the test.
2. Repeat it alone, then under load (while a floor runs), with `cat /proc/loadavg` beside each run:
   red only under load is a timing assumption in the test; red alone too is a real order or state bug.
   [`references/triage.md`](references/triage.md) §The decision tree.
3. Give each repeat its own log name in `artifacts/logs/`, and delete only files you created: another run may own the rest.
4. Unit tests cannot be quarantined: `tests/data/flaky-quarantine.json` takes `tests/specs/*.spec.js` rows only.
   Fix the test's timing or state, or name it red in the PR (rule 9); never widen its tolerance.

## Output and reading budget

Output levels, saved evidence and `--read`: [the common contract](../../../docs/agent-output/README.md). Report the
verdict, required/not-run groups and log paths; a partial or truncated result never proves a pass. Handoff snapshot:
`node tools/ci/session-status.mjs --summary` (`--pr <n>` adds live PR/CI state).

Pinned flags without re-learning CLIs (in a cloud session the MCP form is the router `mcp__apex-tools__apex_verify {operation: fast|pick_tests|cache_check|select_specs|unit_test}`: load it with ToolSearch `select:<name>`; the floor stays the raw loop command):

```sh
./tools/mcp/apex-tools-mcp.sh call apex_verify_change_fast '{"dryRun":true}'
./tools/mcp/apex-tools-mcp.sh call apex_pick_tests '{}'
node tools/ci/bump-cache.mjs --check --json   # the cache check (apex_verify cache_check wraps it)
node tools/track/verify-track.cjs monza          # one circuit (plain CLI; no wrap)
./tools/mcp/apex-tools-mcp.sh smoke
```

Editing this skill: `node --test tests/unit/docs-integrity.test.mjs tests/unit/agent-config.test.mjs` (the prose
path), plus `tests/unit/check-state.test.mjs` when `check-state.mjs` changes.

## Load on demand

- Gate contracts, ratchets, reading a failure → [`references/guards.md`](references/guards.md)
- A test timed out / hangs / a CI shard passes solo but not loaded (or vice versa) —
  step 0 (read-only shard-log anchors), the decision tree and what re-runs a group → [`references/triage.md`](references/triage.md)
- No cache bump after a `js/`/`css/` edit (`?v=dev`; the deploy stamps hashes), and none by hand in `sw.js`;
  `gen-shell` after a manifest change (last edit before commit) → [`references/bump.md`](references/bump.md)
- Engine / physics / `js/game.js` change: which two groups, the master gate, ratchets, vstd-lint →
  [`references/engine-physics.md`](references/engine-physics.md)
- After `sync-pr.mjs` (HEAD is left on `sync-pr-<branch>`, not your branch) →
  [`references/sync-pr.md`](references/sync-pr.md)
- Merging with / pushing to the deploy branch, union sweeps, baseline
  grow/shrink rules, Pages concurrency → [`references/deploy.md`](references/deploy.md)
