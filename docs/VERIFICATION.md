# Verification — the commands, the ladder, the floor, the flake procedure

The one home of the verification commands. `AGENTS.md` §Verification holds the
rules (what to run for which change) in one line each and links here; skills,
TESTING.md and plans link here instead of restating a command. Merged
2026-11-03 (docs/plans/2026-11-03-agent-surface-reset.md §4.9, D-001) from the
ladder note `notes/PREPUSH-GATE-LADDER.md` and TESTING.md's §1 command blocks and
§3 flake procedure.

## Node version

Use Node 22 like CI. Node 24 can round powers differently and change exact mesh hashes.
With nvm, run `nvm install` once and `nvm use` in each new shell from the checkout.
On Codex, prefix a command with `bash tools/env/codex-setup.sh --run`, for example
`bash tools/env/codex-setup.sh --run node --test tests/unit/car-axles-pin.test.mjs`.
This selects Node 22 for the command and its children, downloading it locally if needed.
It skips dependency installation and hook configuration. Use the same prefix with Git to cover its hooks.
Setup itself (no `--run`) keeps its output in `setup-*.log` beside its Node 22 (newest 3) and exports `F1_GAME_CHECKOUT`.
On `executor_registration_failed`, open one fresh task on the last-known-good environment version; do not retry in the same chat.

## By change

What to run for each kind of change (AGENTS.md §Verification points here). Agents run no browser test locally: the
PR's tiers run the groups `pick-tests` names; a whole group (`remote-group.mjs <group>`) dispatches only with Bryce's own opt-in (`APEX_GH_OWNER_WRITE=1`: the dispatch is a gh-token write, recorded as his act), so an agent asks with `needs-decision`. A Bryce-attended session may run ONE named spec locally on his explicit grant, recorded in the PR body.

| change touches | verify with |
|---|---|
| docs or skills only | the docs-only fast path (AGENTS.md §The loop) |
| the shell: `index.html`, `sw.js`, `version.json`, `manifest.json` | the floor (`tooling-fast --changed`) plus `npm run test:service-worker` and the read-only cache check `node tools/ci/bump-cache.mjs --check --json`; the PR runs the browser groups `pick-tests` names (`sw.js`: `offline-precache`, `stall-reload-sw`; `index.html`: `tiny`, `ui`, `baseline`; `version.json` routes to `tooling-fast`; `manifest.json` to `service-worker` only); skill `pwa-cache-service-worker` |
| tools, tests | `tooling-fast --changed` plus the touched test file; the full suite runs on the PR as `Structural guards` |
| one circuit (`js/circuits/<id>.js`) | `node tools/track/verify-track.cjs <id>`; that circuit's foundation cases run on the PR (`tests/specs/circuit-foundation.spec.js` under APEX_CIRCUITS=<id>, or its ADAPTED spec) |
| one subsystem with its own spec | the floor (`tooling-fast --changed`); the spec `select-specs` names runs on the PR |
| `js/render/webgpu/` or `js/render/three/` | the path-scoped rule in `.claude/rules/` says what to run; software probes are not evidence about a player's GPU, so dispatch `gpu-census.yml` on `macos-latest` and read its Verdict step |
| engine / physics / `js/game.js` | the local floor is `tooling-fast --changed`; the groups `pick-tests` names run on the PR; name any left unrun as not-run in the PR |
| a whole browser group (not one spec) | the PR's ready run; `node tools/ci/remote-group.mjs <group>` on the PUSHED branch (`browser-group.yml`, four llvmpipe shards, 10–15 min wall) only with Bryce's opt-in |
| geometry the FLEET build executes (`tools/ci/geometry-paths.mjs`), or a group this box cannot time | locally only the floor (rule 3): never `npm run test:sweeps` here. CI's `sweeps` job runs the fleet on the PR when the diff reaches it (a lighting, car, debris-world or driving-line edit runs only its TARGETED suite there); for earlier proof (Bryce-attended: the hooks ask first) dispatch `ci.yml` with `group: <name>` and read the four Smoke jobs |

## 1. Which tests does this change need?

```sh
node tools/ci/pick-tests.mjs                 # GROUPS, vs the branch point + working tree
node tools/ci/pick-tests.mjs --staged
node tools/ci/pick-tests.mjs js/car/parts.js # explicit paths
node tools/ci/pick-tests.mjs --bg            # only the remote-group.mjs commands, one per browser group (dispatch: Bryce's opt-in)
node tools/ci/select-specs.mjs --since <ref>              # SPECS, one per line, under a time budget
node tools/ci/select-specs.mjs --since <ref> --budget-min 15
```

The routing rules live in `RULES` at the top of `tools/ci/pick-tests.mjs`: coarse
and biased toward running too much (a rule that is too narrow is a missed
regression; one that is too wide costs 10–40 minutes of serialized SwiftShader
per extra browser group). `select-specs` decomposes the picked groups into spec
files under a budget and names everything it skipped; it powers the change-aware
CI gate. A single spec (`npm test -- tests/specs/<file>.spec.js`) is always
preferable to its whole group when the change touches that spec's subject and
nothing else. `tests/unit/test-groups.test.mjs` asserts every group they name exists.

For owner-facing phone screenshots, use the standard iPhone 15 capture preset at DPR 3. Verify both the logical viewport and the output PNG dimensions when comparing orientations. Record whether the capture came from emulation or a physical device, and whether it used the full display or the Safari tab viewport. [iPhone 15 dimensions](COMPONENTS.md#the-viewports-and-what-each-one-is-for) · [Capture commands](AGENT-SURFACE.md#the-owners-phone-one-preset-2026-11-10)

## 2. The local edit loop

```sh
node tools/ci/verify-change.mjs --plan --json               # the same selection, with its budget
node tools/ci/verify-change.mjs --fast --json               # clean tree: exit 2, verdict nothing-ran (expected)
```

Named unit files: `node tools/ci/tooling-fast.mjs <file…> --quiet` (console: FAIL lines, their detail and the
`= tooling-fast` verdict), never a `for f in …; do node --test $f | grep …; done` loop; a `| tail` or `| grep` after
`node --test` masks its exit code, so a `not ok` goes unnoticed. A single file only: `node --test tests/unit/<file>.test.mjs` (package.json has no `test:unit` script).

When a local `--changed` run widens, it starts the selected documentation and fixture guards before the expensive suites. Add `--bail` to stop scheduling after a guard failure. Green runs still execute the full selection. The preflight log records the Node version used for the run.

While a background floor runs, `node tools/ci/tooling-fast.mjs --last` shows its latest progress, including active test files and completed and failed counts. The waiter still uses the terminal verdict.

On Linux containers where PID 1 leaves orphaned zombies, a dead process group can still answer signal zero.
Check `ps -eo pid,ppid,pgid,stat,comm` for members in state `Z` with PPID 1. Prefer a container init that reaps
children. `tooling-fast.mjs` and `sync-pr.mjs` do this automatically: when `/proc/1/comm` is not a known init
(Codex runs `tail`), they re-run themselves under `tools/env/with-subreaper.py` (`tools/lib/reaper.mjs`;
`APEX_SUBREAPER=0` opts out; CI and known inits run in place). For any other command, prefix it with
`python3 tools/env/with-subreaper.py` to collect orphaned descendants while the command runs. For example, use
`python3 tools/env/with-subreaper.py node --test tests/unit/mcp-listing-cost.test.mjs`.
For the background floor, keep `--await` so the wrapper lives through the run. It cannot collect earlier
zombies or supervise jobs that outlive the foreground command. For scripted termination, signal only the
wrapper PID. It forwards TERM, INT and HUP, so sending to the whole group may deliver a signal twice.

A green local `--changed` floor seeds the pre-commit guard cache automatically
when every selected test file ran, every guard file passed in full, and
the checkout tree matched at the start and end of the run. Look for the
`guards-seed:` line, stage all changes included in that tree, and commit
normally. Pre-commit can reuse the verdict for ten minutes while the staged
tree matches.

If the automatic cache misses and you retained the floor log and its source
receipt, set `APEX_FLOOR_GUARD_LOG` on `git commit` to the
`artifacts/logs/verification-<id>.log` named by the receipt. Use the log path
without the `.receipt.json` suffix. Pre-commit checks the receipt after ratchet
processing. It requires complete guard results for the same Node runtime and
staged tree within ten minutes. If neither reuse path qualifies, pre-commit
runs the guards normally.

A green `--changed` run is evidence for the changed slice, not that the deploy
gate will pass (§4). Make ALL source edits first, then verify once: the tests
serve `js/` and `css/` from the working tree.

## 3. The pre-push floor

AGENTS.md rule 3 (the command and the circuit case); the docs-only fast path for prose. No agent runs a browser spec
locally (AGENTS.md rule 5). The ready run may run a pre-board subset. The merge train
runs the full deferred selection (D-061, D-069). A whole group runs on the pushed branch with
`node tools/ci/remote-group.mjs <group>` when Bryce opts in (the group names are the ones
`pick-tests` prints):

```sh
node --test tests/unit/docs-integrity.test.mjs tests/unit/agent-config.test.mjs
```

Run `npm run gen:check` when a generated reader or a tool `@doc` header changed.
Draft pushes run the fast tier and defer the selected browser legs. The structural
guards A–D run `tooling-fast` and feed the check `ready-gate` reads. They run
the whole floor when the diff touches `.github/`, `package.json`, `tools/ci/`,
`tools/lib/`, `tools/hooks/`, `tools/gen/`, `tools/manifest.cjs`, `tests/helpers/`
or `tests/data/ratchets.json`; another `tools/` or `tests/` path stays on `--changed`
when a listed unit test covers it (a test that names the exact tool file, a listed
unit file itself, a `tests/data` file) and the changed-file selection does not widen.
Everything else uses `--changed`. See `guardsScope` in `tools/ci/tooling-fast-select.mjs`. Marking a PR ready starts the full tier on that
head. When the ready run defers the full `selected` plan to the merge train (D-061), it first runs
one pre-board leg with up to two top-ranked eligible specs within 180 seconds of measured test time
(D-069). Eligible specs run whole with one worker and no retries. If none fits, there is no pre-board
leg. A pre-board failure blocks boarding. The train runs the full deferred plan on its fold, and the gate
lands a deferred PR only as a train car (`ci=TRAIN` when gated alone).
A ready flip whose newest earlier run on the same head passed the draft fast tier on attempt 1 on the same base
(`reuse-draft-fast.sh`) stands on that draft run (D-078): the ready-only jobs (smoke, sweeps, staged-boot,
driving-model, renderer-macos, the page/slow node slices) skip, the verdict job marks the run, and merge-gate
re-checks the draft run and lands the PR only as a train car, whose fold runs those jobs. A moved base, a red,
cancelled or retried draft, or a push after the flip runs the full ready tier.
A PR with `priority` or `deploy:red` on its ready run (or on a later push) runs its legs itself. The browser exemption applies only when every changed path qualifies as
documentation or an audited Node-only path. A mixed diff containing a runtime
change or an unknown path takes the normal browser route. Draft deferral
provides no execution evidence for the ready verdict.

`land.yml`'s `gate` check judges the merge result. A ready plan that DROPS a
routed spec (the over-budget pool is full) is red unless every dropped spec ran
green in a `remote-group.mjs <group>` run on the same head and base, first
attempt, llvmpipe (`tools/ci/dropped-group-runs.mjs`, #5480). That dispatch is
Bryce's opt-in (`APEX_GH_OWNER_WRITE=1`), so an agent asks for it with `needs-decision`
BEFORE the ready flip (the verdict waits at most 7 min for a running one); after
the red, once the group is green, flip draft and back. A worker ends its turn at
`land` (skill `steward` §Land).

## 4. The gate is a ladder, and the rungs are not the same size

Three commands are all called "the gate", and each is a strict subset of the next
(guards < tooling-fast < gate ≤ disk):

```sh
npm run test:guards                     # the commit hook's rung (cross-file guards)
npm run test:tooling-fast               # the structural rung; a green run writes the stamp ready-gate accepts
node tools/ci/deploy.mjs --gate-only    # the deploy's node half; reproduces a gate-only red; never pushes
node tools/gen/gen-ladder-figures.mjs --table   # the sizes, measured (never committed)
```

Green below never means green above. `node tools/gen/gen-ladder-figures.mjs`
prints the table (command, unit files it runs, how many it leaves out, when it
runs), measured from `tests/groups.json`, `tests/unit/` and ci.yml's "Pure-node
unit suites" step. The sizes are not committed: every PR that added a test file
changed the same digits, so any two such PRs conflicted on them (14 of 15
deploy-branch reds on 2026-09-29); `docs-integrity.test.mjs` checks the shape
(guards < tooling-fast < gate ≤ disk) and that no doc quotes a size.

The files the whole gate leaves out are the per-circuit geometry sweeps:
`ci.yml` gives them their own jobs, `deploy.mjs` leaves them to CI (running them
in the deploy duplicated ten minutes), and `tests/unit/prepush-gate-coverage.test.mjs`'s
`SWEEPS_ONLY` map enumerates them. Those CI jobs are conditional, so a pin in one
of those files can sit red for a while; if one starts breaking on source edits,
move it into a gate group rather than widening the list.

`tooling-fast` being a subset is deliberate: it is tuned for an edit loop, and
the files it leaves out cost about 7.5 minutes serial on this box (`game-vm-a`
137 s, `game-vm-b` 99 s, `node-slow` 85 s, `sweeps-parts` 54 s, `garage-unit`
47 s are 95 % of it; measured 2026-09-18). The problem was never the split; it
was that nothing said the split existed, so "tooling-fast is green" got read as
"the gate is green". `npm run test:tooling-fast` with no `--jobs` picks its own
width (`--jobs=2` when no Playwright suite or host browser is live and the 1-min
loadavg is under 2, else serial, and it prints which); serial the floor is ~47
min of file time on a 4-core container, `--jobs=3` measured 16.1 min
(2026-10-24, PR #3694). `deploy.mjs` keeps its pinned `--jobs=2`, CI its `--jobs=4`.

**The three incidents behind the ladder** — one shape, a source edit tripping a
pin in a file the pre-push command does not execute:

- **2026-09-02, runs 1888/1889.** Two deploys went red on pins tooling-fast never
  runs. Cure: `gateNodeSuites()` in deploy.mjs derives the Pages gate's node half
  from `ci.yml` at runtime, so the deploy runs exactly what the gate runs.
- **2026-09-10.** Six files sat in `test:garage-unit` / `test:steering-unit`,
  which ran in NO job. Fixed by adding them to the tooling-fast list.
- **2026-09-18.** `tests/unit/quali-persist.test.mjs` pins `setPaused`'s
  teardown as an exact source line; a fourth live-preview panel had to join it.
  `test:tooling-fast` passed 204/206; the break surfaced only when `deploy.mjs`
  reached its `test:state-unit` leg, after a push. The pin itself is good — that
  line is exactly where a new panel gets forgotten — so the fix taught the
  assertion the fourth closer rather than loosening it.

What exists because of them: `deploy.mjs --gate-only` (the gate's code path,
pushes nothing, accepts a dirty tree, keeps the loadavg and live-Playwright
refusals); `prepush-gate-coverage.test.mjs` (every unit file is run by the gate
or named in `SWEEPS_ONLY` with the job that runs it; it caught itself on its
first run). `test-coverage-audit` asks a different question ("is this file in
some topical group?") — a file can pass it while nothing runs it before a push.

### Porting a logic spec to the VM

A browser spec whose every assertion reads an `__apex` JSON hook (no locator, no
screenshot, no DOM) spends SwiftShader minutes on physics the Node VM
(`tools/lib/game-vm.cjs`) runs in seconds. One spec per PR, in this order
(#7261, decision 7253-P4 A; the first port: `longitudinal`):

1. **Eligible?** `node tools/check/vm-portable.mjs` (the lint) and a read of the
   spec: any DOM, locator, screenshot or render-only read stays in the browser.
2. **Twin first.** `tests/unit/<spec>-vm.test.mjs`: the SAME titles, launch
   constants, seat and seed (the VM boots the factory seat the spec pins with
   `pinFactorySeat`), step counts and thresholds, ported verbatim. List it in
   `TWINNED` (`tools/ci/twinned-specs.mjs`) and its gated node group in
   `tests/groups.json`; land it while the browser copy still runs, so CI shows
   both sides green on one head. A twin that needs a looser bound than the spec
   is not a twin: find why the VM differs.
3. **Then cut the spec** to one smoke the VM cannot see (the feature driven
   with the renderer up). Every remaining spec title must be a twin title; add
   the spec to `TWIN_SUBSET` with the reason; `node tools/ci/twinned-specs.mjs`
   must print `0 portable spec(s) still on the browser gate` with no problem.
4. **Evidence in the PR:** the twin's pass line, the spec's per-test seconds
   from `tests/data/spec-timings.json` before and after, and the cases moved.

Next, one per PR: `active-aero`, `aero-zones`, `parts-physics`,
`collisions-deep`, `collision-ai-fixes` (`new-hooks` and `debris` are ruled out: `NOT_PORTABLE` in `tools/ci/twinned-specs.mjs`). Whether a twin exists
already: `TWINNED`; where one does, the port is step 3 alone.

## 5. Flaky tests

Playwright retries default to **1 under `CI`** when unset (`playwright.config.js`);
the change-aware `selected` gate sets `--retries=0` so a flake is news, not a
doubled bill — except a QUARANTINED spec, which `select-specs.mjs` schedules
alone in its own leg with `--retries=1` (2026-10-10, R3-CI-HEALTH-4), so one
quarantined flake cannot red an otherwise green leg. That leg's kill timer holds
both attempts' own timeouts plus setup (`RETRY_SELECTED_JOB_MIN`, 40 min, retry
legs only; 2026-12-01, PR #7824's 900 s spec was cancelled at 18 min with no
junit); a retry that still cannot fit is planned as `--retries=0`. Under `APEX_FAIL_ON_FLAKY=1`
(every browser job in `ci.yml`) a pass-on-retry is a red unless its exact full
test title matches an unexpired policy in `tests/data/flaky-quarantine.json`;
the ledger names an accountable owner, evidence, expiry and review criteria.
Quarantined tests still run and permanent failures remain red. Agents fix real
failures; never skip a test or loosen a tolerance to get green, and a pass that
needed a re-run is a red (AGENTS.md rule 9). Who may re-run what: skill `steward`
§Red 4 (a worker pushes a fresh commit) and §CI (the orchestrator's acts).
`tests/unit/flaky-quarantine.test.mjs` pins the ledger and the wiring.

**Detection is daily, not by hand (2026-10-16).** `.github/workflows/flake-tally.yml`
runs `node tools/ci/flake-tally.mjs --events all --days 2 --propose --issue`
every morning over every FAILED `ci.yml` and `pages.yml` run of the last two
days (a green run holds no unquarantined flake under `APEX_FAIL_ON_FLAKY=1`, a
cancelled run tested nothing), tallied by spec + title, with the repeat offenders
proposed as quarantine rows: a test that passed only on retry in ≥ 2 runs, or
failed first-try on ≥ 3 branches and also passed on a retry in the window. With
no such pass, a test red on ≥ 3 branches goes on the "Fails every time, treat as
a bug" list, never in the proposed quarantine JSON (#14325). While
`tests/data/flaky-quarantine.json` has rows, the tally also reads green
`tip-sweep.yml` runs and green train and deploy-branch `ci.yml` runs, for the
quarantined tests' retries only (at most 200 API calls, `GREEN_CALL_CAP`; 110
measured on 2026-12-21). It rewrites one open issue labelled `flaky`; the ledger
itself stays a PR with an owner and the evidence run.

**Base-red detector.** The same workflow runs every 2 hours in `--base-red` mode
over the failed runs since 1 h before the last complete base-red run (3 h at least, 24 h at most): a spec that failed first-try on 3 or more
unrelated branches, or on 2 including the deploy branch, is a red on the base,
not on any one diff. It opens, refreshes or closes ONE issue labelled `base-red`
("Base red suspects (auto)"). Advisory: nothing blocks on it; it exists so the
tenth session to meet the same red looks at the deploy branch first.

A pass that needed a retry is a red: list the flaky test in the PR like a
not-run group, then fix it or quarantine it. A failed or cancelled selected
matrix is red even if sibling JUnit is clean: missing execution evidence needs a
successful rerun.

## 6. CI and Pages

PR CI validates the PR head; the deploy branch requires one check, `gate`, whose
ci row requires `CI` green on the head (D-031). Every PR push starts CI (a
draft runs the fast tier, §3); `= ci none` after a
push means no open PR carries the sha. A deploy-branch push starts the Pages release
train; there is no separate ship-push CI run. A green PR is not proof that Pages
is live; verify live `version.json` and the apex SHA with `deploy-research`
after Pages succeeds. For failure triage: `node tools/ci/ci-watch.mjs --sha <head> --once`
and agent `ci-red-triage`; never infer a verdict from a running job with zero
failures or from a cancelled superseded run.

A stale shrink-only baseline row (a cap or list above today's count, "lower it") fails on a PR and locally, and
only warns on a merge-train head (`train/*`): each car's own PR run already held it, and no car can lower a row
from inside a train (#8080). `tools/lib/stale-rows.mjs` owns the rule (`staleStrictIds` for circuit rows,
`assertNoStale` for the rest). Growth over a cap fails everywhere.

## 7. Routine status reporting

`node tools/ci/session-status.mjs --summary` returns a bounded snapshot: branch,
push/dirty/live-run state, inventory counts, and up to three failed or unresolved
log examples (`--json` for full data, `--pr <n>` for live PR/CI evidence). The
local log counts describe historical files, not verification of the current
commit; unknown states stay unknown and the ready gate is not evaluated by it.

### Software-rendering timing rules

Browser tests run on CI (llvmpipe runners; per-spec timings are measured into
`tests/data/spec-timings.json`, which `tools/ci/select-budget.mjs` sizes shards
from), so a timeout there is read against that record, not against this box. Two
rules:

- A boot or a click under software rendering costs seconds: drive a sequence
  inside the page (`page.evaluate`) and count `goto`/`reload` calls before
  touching a per-test bound.
- A bound changes only to fit a measurement recorded at the line, never to make
  a run green (AGENTS.md rule 9).

## Related readers

- [AGENTS.md](../AGENTS.md) — the binding rules, one line each.
- [steward](../.claude/skills/steward/SKILL.md) — the PR lifecycle: open, push, red, `land`, where a session ends.
- [TESTING.md](TESTING.md) — test groups, costs, harnesses and the release train.
- [ARCHITECTURE-MAP.md](ARCHITECTURE-MAP.md) — where verification tools fit.
- [AGENT-SURFACE.md](AGENT-SURFACE.md) — CLI and MCP ownership.
- [Focused F1 exports](notes/FOCUSED-EXPORT-DISCOVERY.md) — local skill discovery checks for five clients.
