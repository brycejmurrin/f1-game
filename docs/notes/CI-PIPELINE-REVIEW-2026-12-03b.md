# CI pipeline review — 2026-12-03, second pass

Kind: measurement · Re-measure-by: 2027-01-03

Bryce asked (2026-12-03T23:19Z): "use opus subagents to deeply analyze our git processes actions workflows tests
jobs merge train and look for possible ways to improve make faster more robust", then during the session: "Read each
action deeply and understand how ci tests are selected", "look at recent issues with trains failing and not picking
up PRs or stale", and "consider other lenses or gaps we should review additionally". This note is the answer. Twelve
read-only lenses measured the pipeline as it ran in the 48 h to 2026-12-03T23:20Z (tip `d6ccdb20`); six more cover
the gaps and are folded in under "Gap lenses". Nothing was changed. It follows this morning's review
([CI-PROCESS-REVIEW-2026-12-03.md](CI-PROCESS-REVIEW-2026-12-03.md), PR #8353) and does not repeat it: it says which
of its items landed and whether they worked, then ranks what is new.

## How to read the numbers

- Window: 2026-12-01T23:20Z to 12-03T23:20Z unless a row says otherwise. "Before" and "after" split at the fix
  wave: #8401 reached the tip at 11:27Z (`39525c02`), #8415 at 17:11Z (`621c9795`). After-windows are 6 to 14 h
  long, so after-figures are small samples.
- Weekly figures are the 48 h count × 3.5 and are estimates. A figure marked n=1 comes from one episode.
- Units as this morning: **PR-hours** (a PR waiting), **car-hours** (a `land` PR waiting on the lane),
  **lane-hours** (the single train lane), **runner-hours** (job time). GitHub-hosted time is free on this public
  repo; it matters because that pool queues at peak (below).
- Each lens had one reader. I re-read the cited lines for improvements 1, 2, 4 and 5 on `d6ccdb20`
  (`merge-train.mjs:380,993`, `merge-gate.mjs:677-693,1095-1103`, `land.yml:475-491,1569`, `ci-verdict.mjs:60`,
  `sw.js:1542`). Run-count arithmetic was not second-read.
- PROTECTED is `PROTECTED_CONFIG_PATH` (`tools/ci/merge-gate.mjs:140`): Bryce's own `config-ok`. ROUTINE is a
  config path where an agent's `config-ok` counts (D-034).

## What the fix wave changed

| Measure | Before | After | Lens |
|---|---|---|---|
| Trains merged, of trains closed | 60.8% | 82.6% since 09:00Z (19 of 23) | 3 |
| Train after a red is red again | 56% (10 of 18) | 17% (1 of 6) | 3 |
| Cars landed per wall-hour | 4.16 | 6.15; 6.86 after 17:11Z | 3 |
| Car-hours waiting behind red trains | about 343 in 33.6 h | about 20 in 14.3 h | 3 |
| `land` to merged | p50 2.87 h, p90 7.76 h (n=38) | p50 1.37 h, p90 4.07 h (n=45, optimistic: 20 PRs still open) | 2 |
| Lane idle after a close | p50 8.7 min | p50 0 min after 16:55Z (12 closes) | 2 |
| Fold-only ratchet, clock and car-refusal train reds | 7 | 0 | 3 |
| Per-PR `retest` refusals from a timeout or SIGKILL | 28 in 41.9 h | 0 in 6.4 h | 4 |
| Ready run, green, runner-minutes | 143 | 122 | 1 |
| `land-gate` leg wall | p50 3.3 to 6.2 min | 2.1 min | 1 |
| Merge to live | p50 4.2 min | p50 3.8 min, max 7.7; 58 of 58 Pages runs green | 8 |
| Tip red time | 0 | 0 | 7 |
| Ready run wall (queue included) | p50 18.5 min | p50 30.3 min at the same hours | 5 |

Status of this morning's ten rows: 1 (stall visibility) landed, and it now prints lines nobody acts on (improvement
4). 2 (quarantine expiry) landed and worked. 3, 4, 6 (train) landed in #8394; 3 and 4 work, 4 has a bug
(improvement 1), 6 has had no case. 5 (fold ratchet screen) landed and stopped the summed-byte reds; tree ratchets
still escape (#8476). 7 (floor gaps) landed (`b0a59343`), with one regression fixed the same day (#8411). 8 (stop
browser legs) landed and fires: 114 legs stopped in 5 runs. 9 (`land.yml` diet) landed and cut gate time, but its
blobless clone caused improvement 2, and its retry filter did not cut dispatch volume. 10 (reuse draft verdict)
landed for node suites; the sweeps half has nothing to reuse. Not landed: the `refs/pull` fetch retry
(`merge-train.mjs:977,986`; 0 failures since 12-02), blobless Pages checkouts, the lost-push watchdog.

## How CI picks tests

One `select` job (`.github/workflows/ci.yml:2155`) turns the diff into every other job's work. Full walk-through
with file lines: lens 11 and lens 9.

| Stage | Rule | Falls back to everything when |
|---|---|---|
| Base | First parent of `refs/pull/N/merge`, not the PR's recorded base | base unknown: select everything |
| Change kind | `docs`, `css` or `code` (`change-kind.mjs:46`); a ready PR skips browsers only if every path is prose or a report tool | — |
| Guards (4 shards) | `--changed`: unit files whose text names a changed path, plus `css-*` tests on a css edit | any path under `tools/`, `tests/`, `.github/` or `package.json`: 87% of cars, 100% of trains |
| Node VM slices | `pick-unit-slices.mjs` maps paths to 9 runners; `node-plan.mjs` thins scripts inside each | any unmatched path: all 9 slices (13% of cars); any `tests/data/` path: every script (68% of cars) |
| Geometry sweeps | fleet on `js/track/`, `js/circuits/`, `tools/track/`, `tools/lib/`, `tools/manifest.cjs`; circuit-only diffs scope by id | 24% of cars run the fleet |
| Browser specs | `pick-tests.mjs` path rules → groups → specs, plus edited specs, last failures, helper importers and impact-map pins | `tests/helpers/fixtures.js`: the whole suite, about 19,000 s (3 cars, 2 trains) |
| Packing | each spec billed at its measured median, packed into 360 s legs; oversize, overflow and spill legs; ready and train never drop a spec | — |

Tiers: a **draft** runs two guard shards, lints, the needed node VM rows and a plan preview, no browser. A **ready
PR** runs four guard shards (reused from the draft on a flip, 79% hit), needed node rows, sweeps, smoke,
staged-boot, the macOS Metal job when `js/render` moved, and the selected legs. A **train** runs the ready tier on
the fold as one diff, on GitHub-hosted runners only, with no reuse: p50 71 specs, 38 legs, about 69 jobs, 340
runner-minutes. The per-PR `retest` gate row runs only unit files, on the merge result. The local floor is the
guards `--changed` selection and nothing else.

Measured on all 237 cars and 51 trains (selectors replayed as pure functions): the plan is honest (leg count matched
14 of 14 runs; 50,378 s planned against 48,660 s run; 0 routed specs dropped). A train's spec set equals the union
of its cars' on 51 of 51 trains, and 65% of those spec slots were routed by one car that had already run them
green; train browser legs caught 0 car bugs in the window. One real routing gap: #8283 broke
`track-def-factory.test.mjs`, which reads every circuit through `Tracks.LIST`, so no path pin points at it (98
floor files read the whole roster; a circuit edit selects 20).

## Tonight's trains: where cars were lost

| Train | Opened to closed (UTC) | Outcome | What happened |
|---|---|---|---|
| #8476 | 21:01 | red | Car bug: #8391's ratchet fragment over-booked a tree metric (`assertPinsAll`, job 144596710522), which the fold screen does not measure |
| #8483 | — | merged | Suspects-only bisect train; went green while 13 non-suspects rode in parallel (split bisect working) |
| #8484 | to 22:37 | red | 11 cars. One browser failure: `menu-survey.spec.js` test 30, a 5,000 ms `waitForFunction`, retries 0 (job 144639867876). The only `menu-survey` root failure in 7 days |
| #8485 | to 23:15 | merged | 7 cars; the stack rebuilt on the tip, none of #8484's cars |
| #8488 | to 23:29 | merged | 2 cars. Built in "others" mode, it refused all 11 of #8484's cars as "#8485 carries the bisect half" (job 144670166625); #8485 carried none. Its merge ended the bisect |
| #8500 | 23:37, open at 23:53 | running | 14 cars: all 11 from #8484 plus 3, not halved. The bisect never ran; about 11 car-hours lost so far |

If #8500 goes green, the #8484 red was a flake. If `menu-survey` fails again, it is a car bug and the lane pays for
a second full-size red. Not known at writing time.

Why a green `land` PR did not board (716 discard rows from 95 build logs, 24 h):

| Reason | Rows / PRs | Median wait to boarding | True? |
|---|---|---|---|
| Conflicts with the tip | 104 / 16 | 405 min | yes: owner must sync |
| Ready CI not finished | 100 / 57 | 74 min | yes |
| `config-ok` missing | 67 / 10 | 153 min | yes |
| No CI run ever started on the head | 54 / 4 | 723 min | no: GitHub dropped the event (12-02 16:10 to 17:30Z cluster, plus #8297 at 00:08Z); 0 in the last 8 h |
| Not screened at this head | 50 / 41 | 45 min | by design, avoidable |
| Plan item open | 33 / 11 | — | yes |
| Fold screen "too broad" | 32 / 13 | — | yes; 0 since #8401 |
| "Carries the bisect half" | 13 / 13 | — | 11 false |

Stale closes are rare now (2 in 24 h, 0 in the last 23.5 h). Stale *gates* are not: `land-stall.mjs` printed 19
`STALE-GATE` lines at 23:38Z. 12 of 15 at the next read were cars of the open train, which boarded anyway (the build
never reads gate text), so the lines are noise there, and they replace the real stall line (#8458's conflict since
21:48Z).

## Ranked improvements

Cost: S (one small PR), M (a trial run or a design choice), L.

| # | Improvement | Measured benefit per week | Owner path | Config | Cost |
|---|---|---|---|---|---|
| 1 | Keep the bisect alive across stacked trains | about 160 car-h (n=1) and 3 to 5 full-size re-rides of a red | `tools/ci/merge-train.mjs:993`, `:380` | PROTECTED | S |
| 2 | Gate merge must not lazy-fetch its own result; a non-conflict merge failure is an error, not a refusal | 4 false refusals in 24 min on 12-03; at least 3 PRs/week at 0.5 to 2 h and 135 to 269 runner-min each | `tools/ci/merge-gate.mjs:1095-1103`, `land.yml:613` | PROTECTED | S |
| 3 | Take `sw.js`'s lazy-module list off one line; give a conflicting or `config-ok`-less `land` PR an owner within the hour | conflict: about 237 PR-h, 28 conflicted syncs, 14 train drops; `config-ok`: about 105 PR-h | `sw.js:1542`; `tools/ci/land-stall.mjs`, skill `dispatcher` | no; ROUTINE | S |
| 4 | Stop hiding and re-parking refused gates | about 100 masked refusals; 1,330 to 1,500 no-op dispatches; 35 runner-h of prescribed re-flips per occurrence | `land.yml:475,1569`; `tools/ci/land-stall.mjs:83` | PROTECTED; ROUTINE | S |
| 5 | Re-run rule counts only root failures | about 10 refusals, 18 PR-h, 30 runner-h (n=5) | `tools/ci/merge-gate.mjs:677-693` | PROTECTED; changes rule 9 | S |
| 6 | Halve the job count at peak | ready legs queue p50 7.0 min (p90 24.7) to run 5.9; up to 340 runner-h | `tools/ci/select-specs.mjs:403,1782`; `ci.yml:330` | ROUTINE; two parts need Bryce | S to M |
| 7 | Narrow five fallback-to-everything rules | 146 to 213 runner-h; 0.5 red trains | `node-plan.mjs:206`, `pick-unit-slices.mjs:139`, `tooling-fast.mjs:583,623,1296`, `geometry-paths.mjs:88` | ROUTINE | S each |
| 8 | Split the macOS Metal job; re-cut `vm-b2` | about 10 lane-h, 43 h of earlier verdicts, about 3.5 cap kills (n=1) | `ci.yml:1962-1980`; `tests/groups.json` | ROUTINE; no | S to M |
| 9 | Fewer avoidable train reds: tree ratchets on the fold, flake-aware bisect, fail-fast that fires | up to 12 lane-h and 150 runner-h; 60 to 120 car-h; 10 lane-h | `merge-train.mjs:805,1253`; `ci.yml` | PROTECTED; ROUTINE | M |
| 10 | A `needs-sync` sweep mode | a 23-PR sweep from 42 min to about 1.5 min; about 5 h of orchestrator wall | `tools/ci/needs-sync.mjs:436,448` | ROUTINE | S |

### 1. Keep the bisect alive across stacked trains

`merge-train.mjs:993` sets `mode = onto ? "others" : "suspects"` whenever a bisect is on, so any build stacked on an
open train refuses every suspect, whether or not the train under it carries one. `trainHistory` (`:380`) then ends
the bisect when a merged train is not marked `rebased`. Tonight both fired (table above). Fix: "others" only when
the train underneath holds a suspect; a merged train ends a bisect only if it carried one; correct the refusal text
(`:1820`, `:1831`). No test covers either line.

### 2. The gate's merge asks GitHub for objects that do not exist yet

#8382 made the land-gate clone blobless (`land.yml:613`). `git merge --no-commit` (`merge-gate.mjs:1100`) then
lazy-fetches blobs, including the merge's own result when both sides changed a file, and GitHub answers
`upload-pack: not our ref` for an id no ref reaches. For #8432, `git merge-tree --write-tree 1b90832a 273c21f1`
gives `tests/unit/quali-persist.test.mjs` = `3f94272f`, the refused id. It is deterministic: #8432 was refused twice
on the same head (jobs 144607648091, 144623046121), #8428 and #8466 once each, all 21:19 to 21:43Z. `fail()` at
`:1095` carries no `error: true`, so the status is a red `gate`, not "error, will retry". Fix: build the merge with
`merge-tree --write-tree` and check that tree out (as `merge-train` does), and score any non-conflict failure as an
error. Every gate merge that content-merges a file is exposed until then.

### 3. Conflicts and `config-ok`: the two long true waits

A conflicting car waits a median 405 min and the gate reads "boards the next train" the whole time. `sw.js:1542` is
one 1,433-character regex line listing 84 lazy modules: all 7 replayed `sw.js` conflict hunks are on it, it is the
top conflicting file (8 syncs, 4 train drops in 48 h), and 3 of the 3 dirty `land` PRs tonight conflict there
(#8428, #8466, #8480). Every lazy-module split adds to it. Fix: one sorted pattern per line, or generate the block
from the manifest. Separately, `land-stall` prints a `CONFLICT` and a `NEEDS-CONFIG-OK` line from the train body's
left-out rows, and the orchestrator's light routine launches the sync owner or adds `config-ok` on ROUTINE paths
(#8279 waited 8.7 h for one).

### 4. Refused gates are overwritten, then re-parked

`land.yml:475-491` posts pending "waiting — train #N in flight" without running the gate and without checking for a
prior failure; 29 refusals were overwritten in 48 h, at least 4 of which could not pass (#8051, #8297, #8446,
#8432). The sweep (`:1569`) skips any "in flight" text while any train is open, whatever its number, and between
trains it re-gates parked PRs only to re-park them: 64 dispatches on 41 PRs in 8 h, three PRs using all their
retries. Dispatch volume did not fall after the diet (7.9/h before, 9.0/h after; 54 of 56 for PRs that cannot land
alone). Fix: never park a head whose newest `gate` is a failure; drop the train number from the park text so it
cannot go stale; the sweep skips PRs that can only be parked again; `land-stall` skips cars of an open train and
the orchestrator brief (`orchestrator-brief.md:195`) stops prescribing a re-flip for them.

### 5. The re-run rule refuses what steward permits

`ciRetryVerdict` scans earlier attempts for `failure`, and the `CI` aggregator job fails whenever a needed job was
cancelled (`ci-verdict.mjs:60`), as do verdict jobs and legs stopped by the new early exit. So a "cancelled, zero
failed" run that steward says to re-run once is always refused afterwards (run 46818231323: a macOS timeout plus
the aggregator). 5 of 765 CI runs went green on attempt 2; all 5 were refused and needed a fresh push 0.4 to 8.7 h
later; 2 were one network blip (`Connection reset` on a promisor fetch in tolerance-diff, #8438 and #8446), 1 a
Metal timeout, 2 real test failures. Fix: skip derived jobs (the aggregator, verdict jobs, early-exit legs) when
scanning. Whether a logged infra failure may also be re-run is Bryce's call on rule 9. #8474 (retry in
tolerance-diff) is already a car on #8500.

### 6. Halve the job count at peak

Ready-run wall rose from p50 18.5 to 30.3 min at the same hours because legs wait for a runner: queue p50 7.0 min,
p90 24.7, hourly p90 up to 29.8 min, against a 5.9 min leg. Ubicloud jobs wait 0.3 min. Three levers, cheapest
first: (a) drop the 45 s-per-test floor for specs with three measured samples (`select-specs.mjs:403`): the career
legs are planned at 810 to 923 s and run 116 to 138 s, about 1,600 fewer job starts a week; (b) move train guards
and node suites to Ubicloud (`ci.yml:330`): about 2,800 jobs a week out of the hosted pool and `vm-b2` from 22 to 12
min, for about 250 billed hours, Bryce's cost call; (c) let a train skip specs only one car routed and already ran
green on an unchanged route (`select-specs.mjs:1782`): up to 340 runner-h, Bryce's decision because it narrows what
the fold proves.

### 7. Five rules that select everything for no reason

A ratchet fragment under `tests/data/ratchets.d/` makes `node-plan` run every script (80 cars, the only reason;
about 34 runner-h). `js/roster.js` and six unrouted paths force all nine node slices (about 31). A PR's own unit
test forces full guards where `--changed` has a narrow answer (96 cars, about 55). A `tests/groups.json` edit that
only adds a file forces full guards and a full local floor (about 26). `tools/lib/` and manifest edits the fleet
never reads start the fleet sweeps (up to 67). And one rule selects too little: add the whole-roster unit tests to
the pin set for `js/circuits` and `js/track`, with a `select-recall` case for #8283.

### 8. Two jobs at 80 to 90% of their timeout

The Metal job runs `test:gfx` as one serial 1,444 s step: p90 25.5 min against a 30 min cap, killed at the cap once
(job 143245435865), the last job to finish on 44% of trains. `vm-b2` hit 22.2 of 25 min on a train (run
47098758122); `vm-b1` takes 6.7. Either timeout is a red train. Fix: two Metal shards (or a 40 min cap today);
re-cut the VM slices by current medians, with `ai-teammate-gap-pool-vm` (240 to 360 s) in its own slice.

### 9. Fewer avoidable train reds

After the wave, 4 trains went red: #8476 on a tree ratchet the fold screen does not run (`foldGuards`,
`merge-train.mjs:805`, runs `ratchets.mjs --base` but not `ratchets.test` subtests 1 and 9), #8484 on one browser
spec no car touched, two on `vm-b2` timeouts fixed by #8411. In 14 of 18 reds over 48 h every halved car was
innocent. Fail-fast closed 0 of 4 early (first failure to close p50 17.7 min). Fixes: run the tree subtests on the
fold; a red whose only failure is a browser spec that passed on the base and that no car's files route to rebuilds
at full size with that spec forced, still named as a red (rule 9); a failed job on a `train/**` head dispatches the
close.

### 10. A sweep mode for `needs-sync`

One call takes 110 to 114 s with the default merge check (scenery-catalog rebuild 60.9 s, ratchets 41.4 s) and 1.4
to 3.6 s without; the git part for 22 PRs is about 1 s. That is why a 27-PR sweep hit a 30 min limit at 22. Fix:
skip the merge check for a train-boardable car (the fold screen runs it), one fetch of every head, `merge-tree
--stdin`, and fall back to `refs/pull/<n>/head` when the branch is gone.

## Next in line

| Improvement | Measured | Owner path | Config |
|---|---|---|---|
| Pages: blobless checkouts (this morning's item, not landed) | checkouts are 57% of run-to-live; about 6 runner-h/week and 70 s off each publish | `.github/workflows/pages.yml:302,427,515` | ROUTINE |
| Pages: retry and log the verified-base lookup | one silent 4 s API timeout re-gated the tip: 88 jobs, 7.1 runner-h, 25 min (run 46755814876) | `tools/ci/pages-verified-base.mjs:56-58` | ROUTINE |
| Pages: hourly lost-push check | `41e8e29c` went live 129.6 min late; only a daily cron backstops it | `pages.yml:46` | ROUTINE |
| One boot gate | smoke and staged-boot both run `smoke.spec.js` on nearly every ready run; about 132 runner-h/week | `ci.yml:1510-1849,3352-3407` | ROUTINE |
| Stop a leg mid-spec when the run goes red | 773 leg-min in 22 runs, about 61 runner-h/week; the second pre-spec check fired 0 of 850 times | `ci.yml:2933`, `tools/ci/leg-early-exit.mjs` | ROUTINE |
| `pipefail` in the node-plan step | a throw in `pick-unit-slices` skips node suites and `CI` stays green (0 observed) | `ci.yml:2364-2368,398` | ROUTINE |
| Delete dead paths | Pages call 0 of 53; `train-twins` 0 of 73; inputs-hash cache 0 of 576; `reuse-draft-selected` 0 of 102; `base-green.sh` unreachable | `ci.yml` | ROUTINE |
| The build screens late-green cars itself | 50 "not screened at this head" discards on 41 PRs, 45 min each | `merge-train.mjs:744,1922` | PROTECTED |
| A lone green car rides after 10 idle minutes | 4 episodes, 119 lane-min in 24 h | `merge-train.mjs:1003` | PROTECTED |
| `ship-pr --apply` refuses an open `**now:**` item | 12 of 20 sampled plan refusals; about 11 PR-h/week | `tools/ci/ship-pr.mjs` | ROUTINE |
| RETRIGGER when a `land` head has no CI run after 15 min | 9 heads; #8297 stalled 4.5 h and killed #8315 | `tools/ci/pr-board.mjs` `decide()` | ROUTINE |
| Share the scenery-catalog cache with the gate worktree | 61 s per local merge check | `tools/ci/merge-gate.mjs:1120` | PROTECTED |
| Retire two quarantine rows that meet their exit rule | `engine-audio-offline`, `settings-reload`: 3 cold passes each, 0 in the flake tally | `tests/data/flaky-quarantine.json` | no |
| `spec-timings`: drop the Pages trigger | half its runs fetch nothing | `.github/workflows/spec-timings.yml:36-53` | ROUTINE |
| `lit-wgsl-advisory`: retire or relay | 116 runs, 3.3 runner-h in 48 h; nothing reads its output | `.github/workflows/lit-wgsl-advisory.yml` | ROUTINE |
| One entry per line in hot registries | `policies.json`, `tolerance-exceptions.json`: about 30 conflicts/week | the data files | no |
| Record how a sync conflict was resolved | 52 of 94 syncs conflicted, all hand merges, 0 left a record | `tools/ci/sync-pr.mjs:356` | ROUTINE |
| Tip pass lists every `land` PR | `gh pr list --limit 50`, newest first: latent above 50 | `land.yml:352` | PROTECTED |
| Stale comments | LANES 28 (code: 20), 15-minute budget (code: 10), Pages cron "6-hourly" (daily) | `ci.yml:2463,2164`, `land.yml:153,171` | ROUTINE; PROTECTED |

## Gap lenses

Six lenses cover what the first twelve did not: 13 escapes and test signal, 14 pipeline security, 15 who tests the
pipeline and how it recovers, 16 API quota, runner concurrency, caches and cost, 17 a train simulation and design
alternatives, 18 the local floor and hooks. Their rows are added here as each reports.

## Not measured

- How #8500 ended, so whether #8484's red was a flake.
- The account's runner concurrency limit (the sample peaked at 67 concurrent hosted jobs) and the Ubicloud price.
- Why GitHub delivered no push event for `41e8e29c`, and no CI event for 9 heads.
- Who pressed the five re-runs: all show the shared account.
- Syncs on PRs still open or closed unmerged; session time per hand-resolved conflict.
- Real per-PR node and guards runtime under each fallback rule (slice medians were used).
- After-wave figures rest on 6 to 14 h of data; re-measure rows 1, 4 and 9 after a week.

## Evidence: the lens reports

Each lens report (measured rows with queries and run ids, findings, what it could not measure) is a comment on this
note's PR. Raw TSVs and logs stayed in the review session and are not kept.

| Lens | Subject |
|---|---|
| 1 | Actions run statistics |
| 2 | `land` to merged to live |
| 3 | Train history |
| 4 | Gate refusals |
| 5 | Test-suite cost and tiers |
| 6 | Robustness: infra, cancels, re-runs |
| 7 | Git process: syncs and conflicts |
| 8 | Pages deploy |
| 9 | `ci.yml` read line by line |
| 10 | The other 25 workflows read line by line |
| 11 | Test selection, replayed on 237 cars |
| 12 | Train pick-up and stale |
