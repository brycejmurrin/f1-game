# Merge train, 2026-11-18

Kind: design · Re-measure-by: 2027-01-15

Decision: Bryce, orchestrator chat 2026-11-18 ~10:15Z (relayed in its brief with the time), asked "How do we still have so many open PRs can we somehow merge them" and then picked "Merge train (Recommended)". He tapped `config-ok` on #5731 in person at 11:18:45Z. Its docs/DECISIONS.md row is D-035 (#5742).

Summary: 91 open PRs and 23 at `land` (10:12Z) drained at 4–6 merges an hour: each merge moves the tip and every other `land` PR re-gates or retests. A merge train lands up to 12 (10 until #6528) green `land` PRs with one CI run and one `gate`. Native merge queue: not available here. Custom train: `tools/ci/merge-train.mjs` and land.yml's `train` job. It needs no ruleset or settings change. Re-measure: merges per hour and train red rate after a week of trains.

## The two options

**GitHub merge queue (native).** Not available: "Pull request merge queues are available in any public repository
owned by an organization, or in private repositories owned by organizations using GitHub Enterprise Cloud"
(docs/notes/AGENT-RESEARCH-2026-10-28-CICD.md §merge queue, which quotes the docs page). `brycejmurrin/f1-game` is
owned by a user account. A move to an organization would also need every workflow to handle `merge_group` and `gate`
to be posted on merge-group refs. That is a repository move, not a config proposal, so it was not pursued.

**Custom train (built).** It uses the existing landing route without change. A train is an ordinary PR whose head
branch is `train/<stamp>-<cars>`, opened with `land` + `train` by LAND_TOKEN (so `pull_request` CI runs on it). It
lands through CI, then `gate`, then arm, with a merge commit. Every car's head is then in the deploy branch, so
GitHub marks each car merged. Nothing new merges, arms or pushes the deploy branch. The ruleset ("Deploy-reset",
one required check `gate`) is untouched.

## What the train is allowed to do

- Read GitHub state. Fetch car heads as git objects into the deploy-branch checkout. Write merge commits with
  `git merge-tree --write-tree` + `git commit-tree`: no worktree, no hooks, no npm, no PR code.
- Push ONE branch `train/*` (LAND_TOKEN), open ONE PR from it into the deploy branch, label it `land` and `train`.
- Close its own train PR (with a result marker and one comment) and delete its `train/*` branch.
- Nothing else: it never pushes a car's branch, the deploy branch or a label on a car. It never merges, arms,
  cancels or re-runs. `dispatch:merge-pause` stops it.

## How the train's gate keeps every per-PR row binding

`merge-gate.mjs` treats a `train/` head branch as a train. Its rows:

| row | measured on |
|---|---|
| open, hold, plan | the train PR (its body is a closed Plan with the gate-exempt `land:` item) |
| ci | the train head's own `CI` run (full tier: the train is never a draft) |
| base | the deploy tip, as for any PR |
| config, raise | **each car**: head = the fold of the manifest's car heads onto a deploy-branch commit (first-parent chain, second parents, each tree = the clean merge-tree of its parents), then per car: open at that head, `land`, and its own open, hold, plan, ci, config and raise rows (`evaluate --trusted`) |
| gen, ratchets, retest | the train head merged onto the current tip, as for any PR |

So Bryce's `config-ok` and `ratchet-raise` stay per PR, and a `hold` on any car refuses the train. A car that changes
its head, loses `land` or gets a red row refuses the train too. A forged `train/` branch fails the proof: any byte
that is not a clean merge of the named heads onto a deploy-branch commit refuses.

## Picking and bisecting

- Candidates: open, ready, `land`, no `hold`, not a fork, not a train. `priority` goes first, then oldest. Only a PR
  that is landing alone is skipped: auto-merge armed, or its own `gate` reads success while a land run for it is still
  queued or running (`soloLane`, `landRunsInFlight`; #6528). Until #6528 every car whose `gate` read success was
  skipped as "it arms alone", which orphaned a PR whose arms all lost to the tip (§Orphans). Each candidate's trusted rows must pass. `base` is
  the train's row, and gen, ratchets and retest are measured on the train.
- Screen (#5864): trains #5840 and #5862 closed red on the gate because cars that were each red alone on the tip
  boarded on their trusted rows. land.yml's `train-screen` job (read-only token, no secret) runs
  `merge-train.mjs --screen`. It makes the same fold and runs merge-gate's `ratchetsOnMerge` on each cumulative
  fold, so a car that turns the fold red is left out and the fold stays where it was. The build (`--screen-file`)
  takes only the cars the screen measured green at their head. A missing verdict opens no train, and while a train
  is open the screen skips. #5862 measured alone: #5668 hud.js codeLines and eagerBytes +147, #5679 eagerBytes
  +2057, #5730 assertPins +1. The sum, +2204, is the train's eagerBytes overage.
- Fold onto the tip in order; a conflicting car is left out ("conflicts in … (sync-pr.mjs)") and the next is tried.
  At least 2 cars, unless the bisect cap is 1 or the one car is an orphan (§Orphans).
- One train is open at a time. The builder closes a train when a car moved (`stale`: rebuilt from the current state)
  or when its CI or `gate` failed (`red`).
  With no completed `CI` check-run, it reads the head's newest CI workflow run: cancelled closes the train `stale`,
  failure / timed_out / startup_failure close it `red` (PR #5809; train #5814 waited an hour on a cancelled run).
- A train's browser legs skip the shared PR lanes: select-specs `trainHead` gives every leg of a `train/*` head
  lane -1, a group of its own per leg (PR #5809; train #5804's 42 legs waited 2.7 h in the lanes).
- Bisect: a red train of n cars caps the next at floor(n/2). A car alone in a red train is left out until its head
  changes. A merged train resets the cap to `TRAIN_MAX`, 10 (5 until Bryce's 2026-11-18 ~19:50Z "Bigger trains 5→10"): a red
  train of 10 bisects to 5, 2, then 1. The window is 24 h of closed trains. `TRAIN_MAX` is 12 since #6528 (§Cap).
- Suspect probes blame only the train's own failed tests (#13662, 2026-12-19). A red close records the train head's
  failed test ids (`tests/specs/<id>.spec.js › <name>`, from its junit) in the result mark's `probe.tests`. A car's
  probe that is red only on tests the train head passed is a base or probe fault, not that car's red: it names no
  culprit (`probeVerdict` → `unknown`), so the suspects wait or the bisect halves. Train #13659 held four innocent
  cars (#13621, #13627, #13636, #13648) because their probes hit the race-start hang (#13643) in
  `career.spec.js` on a test the train head passed, and the spec-level match blamed them. With no test ids read (an
  older mark, an unread junit) the probe falls back to the spec-level match. Pinned by
  `tests/unit/merge-train-base-run.test.mjs` ("a probe red only on a test the train head passed names no culprit").

## Orphans and the default lane (#6528, 2026-11-25)

Bryce, orchestrator chat ~07:00Z: "1 + 2 + 4 now" and "Train re-counts budgets". Evidence: #6444 (head `215eba44`)
read `gate` success at 05:20Z; each of its 3 arms lost to a moving tip; land.yml run 45552131968 logged "retry budget
spent (3 of 3) … the next train re-gates"; train #6524 (06:44Z) then listed it under "Not in this train" as "its own
gate already passed (it arms alone)". It sat about 1h20m; #6451 the same (issue #6528).

- A green `land` PR with `auto_merge` null and no land run of its own in flight is an orphan: it boards. Armed, or a
  run still queued/running for it (a `pull_request_target` run naming it, or a `Land retry pr=<n>` dispatch), it is
  left out as landing alone. Deploy-branch runs (sweep, Pages, schedule) name no PR and are not counted, nor the run
  building the train (`GITHUB_RUN_ID`).
- With that, every green `land` PR that is not mid-arm rides: 2 or more of them make a train at the next train run
  (the :17/:47 schedule or a Pages success), and a lone orphan rides a 1-car train.
- Not changed: land.yml's own arm still takes a PR whose gate passes first (one arm per run); a train still holds its
  cars (`resolveLandable`, `queue_blocker` "car of open train"). The arms that lose the race no longer strand.

## Cap (#6528)

The cap had never bound (docs/archive/notes/PROCESS-REVIEW-2026-11-24.md §3.2: trains averaged 2.5 cars), because green PRs
that armed alone were not candidates. Closed trains from the API, 2026-11-25 07:30Z:

| window | trains | merged / red / stale | per-car red rate (MLE, independent cars) | best single-shot size |
|---|---|---|---|---|
| since 2026-11-18 | 67 | 27 / 21 / rest | 0.185 | ~5 |
| since 2026-11-20 (the screen) | 41 | 20 / 6 / rest | 0.105 | ~9 |

The six reds since the screen: #6061 (gen+ratchets), #6229 and #6346 (retest), #6241 and #6510 (CI), #6473
(ratchets, the stale-fragment shape §Re-snap now cures). Taking one ratchet red out puts the rate near 0.085, whose
single-shot optimum is ~11–12 cars; the bisect recovers part of a red train, which favours the larger side. So
`TRAIN_MAX` = 12 (10 by Bryce's 2026-11-18 "Bigger trains 5→10"). Every 10-car train of 2026-11-19 (before the
screen) closed red; the largest since, 9 cars (#6462), merged. The screen costs about 70 s a car (653 s for 9 cars,
2026-11-25 01:37Z), so `SCREEN_BUDGET_MS` is 16 min (was 12) and train-screen's job timeout 25 min (was 20);
tests/unit/merge-train.test.mjs pins both against `TRAIN_MAX`. Re-measure the red rate by size on the Re-measure-by date.

**Dynamic size (2026-12-30, Bryce: "Can we make it more dynamic"; retro #15683 Q3).** The cap went 12 → 20
(2026-12-01) → 8 (#10815, 2026-12-11); at a fixed 8, full trains left 12 and 17 green labelled PRs behind, and waiting
for a first train was 35% of PR time. A train now takes `TRAIN_BASE` = 8 cars by default and `TRAIN_MAX` = 12 is the
hard ceiling. `trainSize()` replays the closed trains of the last 24 h, oldest first: two full merged trains in a row
grow the size to the last one's car count + 2 (8, 8 → 10; 10, 10 → 12); a car red puts it back to 8, and the bisect
still halves the red train's own cars; a stale close or a base red (no car's red) changes nothing. A merged train
of 8 or more cars that is under the size is neutral (it was built before the size grew); a smaller one is back to 8.
The size grows only while more than 8 cars wait. `SCREEN_BUDGET_MS` is unchanged (12 cars at 75 s is 15 of the 25 min);
a stacked train follows the size up to `STACK_MAX` = 10 (§Three fixes of 2026-12-31). The plan line's
`cap=` is the smaller of the size and the bisect cap; the build logs `train size: cap=10 (2 full green trains: #a, #b)`
or `cap=8 (reset: train #n red, was 10)` when the size left the base or fell back to it.

## Three fixes of 2026-12-31 (#16031, retro #16007)

- **Same-tree hold (M1).** A stacked train's base is the head of the train below it, and that train merges as another
  commit with the same tree. Train #15892 proved a base red on 988555e9; the tip was then eec43175 (same tree), the
  commit ids differed, and #15925 left with 8 cars to the same red (54 min). `tipBaseRed` now matches the tree, and
  `planTrain` also asks it about the head a fold stacks on. Only `deploy:red` fixers board until the content moves.
- **Red memo (M2).** The screen file's `reds` keep each red fold's reason beside the green `memo`, under the same key
  (screener, base tree, parent tree, fold tree). #15815 was measured red at one head in 17 screens in 24 h. A red is
  never kept when a step hung, was killed or named a machine fault (timeout, disk, network), and is measured again after `RED_MEMO_MS` (60 min) or at any new head.
- **Ten cars on a stack (M3).** `STACK_MAX` 8 to 10 and `STACK_BUDGET_MS` 12 to 15 min: unmemoised stacked screens
  reached fold 8 at a median 9.7 min and fold 10 at 11.4 (slowest 14.6). A stack passes 8 only after two full green
  trains with more than 8 PRs waiting. About 11 to 14 of 17 full screens would still finish before the train below.

## Re-snap: the train re-counts line-count fragments (#6528)

#6522 and #6421 went red after another PR merged: a `tests/data/ratchets.d` fragment snapped against the old base
left the merge result over by 1–2 on js/game.js codeLines/lines. A topic branch's `--update` sets a touched file's
ceiling to its value, so a LOOSE base ceiling (slack s) is folded into its delta; a sibling that spends s leaves the
merge over by s although neither grew past its own budget (#6522's fragment: game.js codeLines −2, lines −1).

`resnapTree` re-snaps the car's own fragment on each fold step, with `ratchets.mjs`'s own functions
(`applyFragments`, `mergeFragment`: delta += value − ceiling, as `--update` writes it), never a hand edit. A row is
re-snapped only when all hold (`resnapVerdict`):

- a line-count row (`lines`, `codeLines`) of a file the car changed since its merge base with the train base;
- the fold was not already over on it before this car (someone else's overage is never the car's to raise);
- the commit hook would absorb it (`autoRaiseBlockReason`: at most 40, not a slack-0 entry);
- the overage is at most min(own growth − its fragment's delta, the slack at its merge base): the car gets back exactly
  the slack its own snap counted on. A car over its own ceiling at its head, or growing past it on the merge, is not
  re-snapped; the screen and the gate's ratchets row then red it as before, and `ratchet-raise` stays Bryce's.

It is pure git + JSON (blobs, a private index, `write-tree`): no PR code, so the build job runs it, and `verifyTrain`
re-derives it, so the train head is still a proof: a tree that is the plain merge where a re-snap was due, or a
re-snap that was not due, refuses. The car's commit message and the train body name each re-snap. Tree-wide metrics
are out of scope: the boot wall needs PR code, and the pin counters are already judged diff-relative on the merge.

## Two trains in flight (#6584, 2026-11-25)

Bryce picked "Two trains in flight" at about 10:15Z (relayed by the orchestrator). The next train is built while the
open one runs CI. The change lives in `merge-train.mjs` alone; land.yml is unchanged.
- **Stack.** While train N runs and nothing is stacked, the screen folds the next candidates (none of N's cars) onto
  N's HEAD, in a worktree whose HEAD is that head. The build pushes the fold as a bare ref
  `train-next/<N's head>-<cars>`. There is no PR, and ci.yml has no push trigger, so N+1 runs no CI and holds no
  runner. land.yml still sees one open train. The fold itself is the manifest (`readStack`).
- **Promote.** Once N's head is on the deploy branch (N merged), the build opens N+1's `train/*` PR from that very
  fold. Its manifest base is N's head, which is now on the deploy branch, so `verifyTrain` and every gate row run as
  for any train. Merges stay in order.
- **Restack.** If an N+1 car moves, loses `land` or gets `hold` while N runs, the rest is refolded on N's head.
- **Rebase.** If N closes unmerged (red, stale, or by hand), N+1's cars, without N's, are refolded on the tip and
  opened at once. That train is marked `rebased`, so when it merges it does not end N's bisect: the train after it
  still takes half of N's cars.
- A screen skips while a train is stacked; the build acts on the stack. A screen stacked on a train that closed
  before the build ran opens nothing, and the next run screens onto the tip.
- **Measured** (23 trains opened in the 48 h to 2026-11-25 12:00Z): a merged train takes a median 24 min from open to
  merge, the next train opened a median 23 min later, and a merged train carried 2.6 cars. The stack takes the
  screen (~70 s a candidate) out of that gap, and a red base no longer costs a full screen cycle. The gap is left
  waiting for the next trigger (the :17/:47 sweep or the Pages success, a median 28 min after a merge). The
  land.yml follow-up below closes most of it.
- **Push trigger (land.yml, #6584 follow-up).** `train-screen` and `train` also run on a push to the deploy branch,
  the event `on.push` already carried for the sweep. A merged train N moves the deploy branch, so that push's run
  promotes the stacked N+1 at once (or screens onto the new tip when nothing was stacked). It also cures #6652 nit 4:
  when N merges between one run's screen and its build, the merge push's run queues behind that build in the
  `land-train` job group and re-reads N's state, so no sweep cycle idles. Push runs share the `land-stale-sweep` run
  group: the newest pending push replaces an older one, which re-reads the same state. Not on `train/**` or
  `train-next/**`: a push event runs the pushed ref's own land.yml, which there is the fold of PR code, with
  LAND_TOKEN. Cost: one screen (npm ci, then a skip while a train is open) per deploy-branch merge.

## Speculative CI, stale cars, cleanup and the pause (#6667, 2026-11-25)

Bryce's "Yes, one PR" (about 17:45Z, relayed by the orchestrator) for four changes in `merge-train.mjs`,
`merge-gate.mjs` and land.yml's `train` job.
- **Speculative CI.** When the build pushes the stacked ref, it also opens that same fold commit as a PR of its own
  (`train/<stamp>-<cars>-on<N>`, manifest `onto: N`, label `train`, no `land`). It gets the full `pull_request` tier
  while N runs. Without `land`, land.yml, the builder (`isStackPr`) and the bisect history all ignore it. On promote,
  the build adds `land` to that PR and drops `onto`. No new PR opens and no new run starts: the gate's ci row reads
  that PR's own CI on the same head, and verifyTrain and every car's rows run as before. Its retest row re-tests the
  tip merges since that run (N's merge commit among them) unless every one is already in the head AND the run's
  recorded merge tree (`apex-guards tree=`) is byte for byte the gate's own merge (`sameMergeTree`). Restack, rebase
  and drop close the speculative PR and delete its branch.
- **Cost bound.** At most one run per stacked ref: a PR is opened only at the push that makes the ref, never while
  waiting, and the build never pushes to it. No run starts while N is red (its CI check or run failed, a job failed,
  or a read failed). On the merged path the run costs nothing extra: it is the run the promoted PR used to start. A
  stack closed after its run started wastes that one run (a full tier is ~117 runner-min; trains went red or stale in
  9 of 22 cases over 49 h, so about 45 runner-min per stack on average). The gain is N+1's CI time (median ~16 min)
  taken off every two-train cycle.
- **#6667.** A car that merged outside an open train closes the train `stale` (train #6580 sat ~6 h). A `gate` that
  refuses only its retest row for breadth closes it `stale` too, not red: merge-gate's summary line carries
  `retest-broad`, and `broadRetest` reads it.
- **Cleanup.** Each build deletes `train/*` branches that no open PR has as its head, and `train-next/*` refs whose
  name does not parse. The build already owns train refs, and prune-branches.yml stays dispatch-only ("nothing may
  delete branches on its own").
- **Pause.** The `train` job honours `dispatch:merge-pause` only on Bryce's own click, as resolve, arm and the sweep
  do. An unreadable read still pauses.

## Follow-ups to trains-first (#6679, #6686; issue #6667, 2026-11-25)

Bryce's "Tap now + follow-ups" (about 19:17Z, PR #6686 comment 7171942231) and the #6679 test follow-up (comment
7171844314), from the reviews at PR #6679 comment 7171823128 and PR #6686 comment 7171914291.
- **Car cap by retest seconds** (finding 5). The screen stops adding cars once the fold's own retest bound passes the
  gate's own refusal line, `RETEST_REFUSE_MS` (0.8 × the 420 s cap = 336 s; merge-gate's retest row refuses at the
  same constant). The bound is `retestBound`: the gate's `retestPlan`, `gateSelection` and committed timings
  (`gateEstimate`, 3 workers), with the tip side read as reaching everything, because the tip merges after the
  train's CI are not known at fold time. The first car always rides; a refused car is recorded red in the screen
  verdict and rides a later train. No new number. Measured on the live folds of 2026-11-25: every train of the day
  widens its own selection (`tests/data/load-budget.json`, `tools/manifest.cjs`, `tests/groups.json` or land.yml),
  so its bound is only the touched `tests/unit` files: 74 s for 12-car #6687, 96 s for 7-car #6580. Only a fold
  that never widens is bounded by its own selection, which is ~280 s for one `js/` file alone; #6580's first two
  cars (#6466, #6514) read 425 s and 457 s, so the second would have waited. A retest that is broad because the base
  aged (the tip side) is still closed `stale` by `broadRetest`, and the rebuild onto the fresh tip starts with no
  tip side.
- **Orphan stacked refs** (finding 1). land.yml post counts a `train-next/` ref as a train in flight only while it
  backs an open `train/` PR with `train` and no `hold`: its base is that PR's head (the train under it), or its sha
  is (its speculative PR). In the promote window (train N merged, N+1 not yet promoted; the #6692 review's
  finding 1) it also counts while its base is on the deploy branch and every car of it is open with `land`. An
  orphan left by a degraded build parks nobody. The wait names the stacked train by its
  cars: the ref's 40-hex base pushed the status past GitHub's 140 characters and cut the suffix the sweep matches.
- **One in-flight definition** (finding 4). `trainInFlight` in merge-train.mjs (soloLane's `trainOpen`) and the
  post, retry and sweep reads all count a ready `train/` PR of this repository with `train` + `land` and no `hold`.
  A `deploy:red` PR keeps the soloLane exemption only while the deploy tip is red, as post exempts only the base
  row's fixer; a stale label on a green tip boards like any car.

### PRs that can never board (finding 2)

A PR whose head conflicts with the cars ahead of it is dropped from every fold ("conflicts in …"). While trains run
back to back, post never arms it solo ("waiting — train #N in flight"), so it lands only in a gap with no train in
flight: the sweep re-gates its stale pending after 900 s, or a push or label flip does. The cure is the conflict's:
`sync-pr.mjs` onto the tip after the conflicting car lands, and the next fold takes it. The orchestrator's escape for
a stuck or looping train is a hand close with the `merge-train-result` stale marker.

## Merge tiers and the docs lane (#13306, D-086, 2026-12-17)

Boarding order was `priority`, then STARVED, then the stable fold order, then age, so a red fix, a `priority` PR, a
normal PR and a docs-only PR shared one queue and prose waited behind code trains. `tools/ci/merge-priority.mjs`
(pure) now decides: `tierOf` (0 red-fix: `deploy:red`, `revert/*`, a `redFix: true` body line; 1 `priority`;
2 normal; 3 docs), `boardOrder` (tier, then STARVED, then the fold seat, then age, then PR number: a total order),
`laneOf` (`docs` | `code`) and `splitLanes`. Docs means prose to both pages.yml's `paths-ignore` (no Pages train on
merge) and CI's `isCiDocs` (the code steps skip), both imported; pages.yml alone would make `.claude/hooks/*.py` docs.
Unread files are never docs.

Wiring is PROTECTED (merge-train.mjs, land.yml) and attended: `carCandidates` takes `rank` / `lane` / `filesOf`
(without them, today's order). merge-train imports merge-priority statically, so merge-priority.mjs, pages-rearm.mjs,
change-kind.mjs and tools/lib/git-run.mjs join the gate's import closure, which PROTECTED_CONFIG_PATH must cover
(#5467): the attended patch adds them there. land.yml then keeps one open train per lane. The
patch and its merge-train test ride the PR for #13306.

## Residual risks (accepted)

- A `hold` added to a car after the train's `gate` success and before GitHub merges the train is not re-read. This is
  the same seconds-wide window as the tip moving after post's read (land.yml header STALE TIP).
- "GitHub marks each car merged" is GitHub's own behaviour when a PR's head commit reaches its base branch. The first
  live train is the proof, and this PR's Plan records it.
- The dispatcher may see a train PR as an unowned PR. It closes within one CI run, and `train` marks it.

## Re-measure (2026-12-18): red rate by size

Unmerged share of `train/` PRs opened 2026-12-15T08:00Z to 12-18 (from the closed-PR REST list; cars = PR numbers in the
head ref; "unmerged" counts every close without a merge, red and stale alike, so it is an upper bound on the red rate):

| cars | trains | unmerged | share |
|---|---|---|---|
| 1 | 29 | 4 | 14 % |
| 2 | 23 | 5 | 22 % |
| 3 | 15 | 7 | 47 % |
| 4 | 23 | 8 | 35 % |
| 5 | 14 | 4 | 29 % |
| 6 | 7 | 3 | 43 % |
| 7 | 6 | 3 | 50 % |
| 8 | 48 | 20 | 42 % |

The largest train in the window had 8 cars (it was 9 at the 11-25 measure; `TRAIN_MAX` is unchanged at 12). The unmerged
share rises with size, from 14 % at one car to about 42 % at eight, and 8 is the modal size. Read per car, 42 % over eight
cars is about 0.065 per car (1 - 0.58^(1/8)) and 14 % at one car is 0.14, so a car's risk is not size-independent: much of
the unmerged share at one car is a train closed for a cause the car did not bring. The 11-18 note's single-shot optimum
of 11–12 cars assumed about 0.085 per car; this window's 0.065 at the modal size is in the same range. The cause split
(red vs stale) was not read, so this is an upper bound. `TRAIN_MAX` is not changed by this note. Next re-measure: 2027-01-15.
