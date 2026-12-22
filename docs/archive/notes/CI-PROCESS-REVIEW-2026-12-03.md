# CI and process review — 2026-12-03

Kind: measurement · Re-measure-by: 2027-01-03

Bryce asked (2026-12-03T08:50Z): "launch a fable session running opus subagents to due to we deploy review our
processes tests trains how ci runs work how we can improve have agents analyze git history all workflows and actions
and jobs and logs". This note is the answer: eight read-only lenses measured the deploy branch, the 26 workflows, a
week of Actions runs and their logs, the merge train, the test tiers, Pages and the PR lifecycle, and the
improvements are ranked below. Nothing was changed. Tip at start: `b4587201`.

## How to read the numbers

- Windows: git history and trains 2026-11-19 to 12-03 (14 days); Actions runs and PRs 2026-11-26 to 12-03 (7 days).
- Most weekly figures are extrapolated from samples of 20 to 75 runs or 40 PRs. Each row says so; the report for
  its lens (linked at the end) gives the query, the sample and the run ids. A row marked "estimate" has a wide error.
- Three units appear and they are not interchangeable. **PR-hours** is wall time PRs spend waiting. **Lane-hours** is
  time with no train in flight. **Runner-hours** is job time. The repo is public, so GitHub-hosted runner time is not
  billed (only Ubicloud is, about 476 h/week); runner-hours matter because the shared pool saturates at peaks (land
  jobs that do 6 s of work queued 15 to 27 min on 11-30, lens 3).
- Each lens had one reader. I re-read the cited file lines for rows 1, 2, 4, 6, 8, 9 and 10 on `b4587201`; the
  run-count arithmetic was not second-read.
- PROTECTED means `PROTECTED_CONFIG_PATH` (`tools/ci/merge-gate.mjs:140`): Bryce's own `config-ok`. ROUTINE means a
  config path where an agent's `config-ok` counts (D-034). The four merge-train fixes already in flight (screen bound,
  fail-fast, quarantine-aware cause, culprit comment) are not repeated here.

## The shape of the system this week

| Measure | Value | Lens |
|---|---|---|
| PRs landed, 14 days | 1,256 (632 solo, 624 as cars on 154 merged trains); week 1 to week 2: 546 to 710 | 1 |
| Train attempts, 14 days | 257 to 259; 60% merged (66% since 11-25); cars per train p50 3, p90 10, max 20 | 1, 5 |
| Train-first since 12-01 | 0 PRs landed solo on 12-02 and 12-03 (107 and 27 by train) | 5 |
| `land` label to merge (40 PRs) | p50 2.35 h, p90 9.3 h; 80% of a PR's wall time | 8 |
| Green CI to merge | train cars median 1.13 h; solo PRs (before train-first) 0.17 h | 1 |
| Actions volume | about 15,450 runs and 4,420 runner-hours a week; selected browser legs are 58% of it | 3 |
| `land.yml` | 10,672 runs a week (36.5% skipped); about 4.3 land-gates per merged PR | 3 |
| CI red rate | 235 of 2,293 `ci.yml` runs (10.2%); 72% are the PR's own bug, 17% a budget, ratchet or guard | 4 |
| Cancelled runs | 1,011 in 7.4 days, all designed; 9 of 21 sampled CI cancels already had a failed job | 4 |
| A red train | 356 runner-minutes on average, plus about 30 min of the single lane | 4, 5 |
| Deploy tip red, 14 days | 22 to 24 episodes, about 29 h, almost all before train-first | 1, 7 |
| Merge to live since 12-01 | p50 4.7 min, p90 29.7 min, 0 red deploys in 67 runs (before: p50 24.7 min) | 7 |
| Draft run / ready run | about 28 / 133 runner-minutes; 12 / 14 min wall | 6 |

What already works and needs no change: setup overhead (npm, Chromium, apt are cached, 15 to 20 s a job), docs-only
PRs (about 4 runner-minutes), job timeouts (every job has one, no sampled leg came near it), label churn (low), the
Pages gate reuse on single-commit pushes, and train-first itself, which removed the tip reds.

## Ranked improvements

Ranked by measured benefit against cost. "Cost" is S (one small PR), M (one PR with a trial run or a design choice)
or L.

| # | Improvement | Measured benefit per week | Owner path | Config | Cost |
|---|---|---|---|---|---|
| 1 | Make a stalled `land` PR visible | 2 PRs stuck 16 h each (31 PR-h) plus 4 stalls of 3 to 5 h in one snapshot; 133 PR-h queued | `tools/ci/pr-board.mjs:184`, `tools/ci/land-stall.mjs` | no | S |
| 2 | Defuse the quarantine-expiry midnight red | 2 train reds on 12-03, about 2 reds/week; next due 2026-12-06T00:00Z | `tests/unit/flaky-quarantine.test.mjs:42-51` | no | S |
| 3 | Start the next train when one closes | 12.5 lane-h/week idle (p50 17 min per close); about 6 lane-h back | `tools/ci/merge-train.mjs`, `land.yml` | PROTECTED | M |
| 4 | Keep non-suspect cars moving during a bisect | red-again rate 38% after a red (21% overall); up to 330 car-h/week (upper bound) | `tools/ci/merge-train.mjs:209` | PROTECTED | M |
| 5 | Screen the fold for summed ratchets and never-grow guards | about 13 train reds/week (9.5 + 3.8), about 80 runner-h | `tools/ci/merge-train.mjs` screen, `ratchets.json` | PROTECTED (screen) | M |
| 6 | One car's own refusal drops that car, not the train | about 10 car-h/week and a bisect each time | `tools/ci/merge-train.mjs:965` | PROTECTED | S |
| 7 | Close the local-floor gaps | 8 of 47 sampled reds were floor-coverable (about 38/week); CSS gap 1 to 2/week; VM suites about 5/week | `tools/ci/tooling-fast.mjs:1070`, push hook | hook PROTECTED, rest no | S to M |
| 8 | Stop browser legs once a non-browser job is red | about 229 runner-h/week; relieves the peak queue | `.github/workflows/ci.yml:2733` | ROUTINE | M |
| 9 | Put `land.yml` on a diet | about 260 runner-h/week, about 100 s off every gate, about 180 fewer runs a day of API quota | `.github/workflows/land.yml:531,576,604,1680,1731` | PROTECTED | M |
| 10 | Reuse the draft verdict for node suites and sweeps; retire the reuse that never hits | about 125 runner-h/week; `reuse-draft-selected` hit 0 of 20 | `.github/workflows/ci.yml:867,1306`, `tools/ci/reuse-draft-selected.mjs:73` | ROUTINE | S |

### 1. Make a stalled `land` PR visible

#8259 and #8263 were flipped ready on 12-02 (16:44Z and 17:23Z) and no `ci.yml` run started, so each has only its
draft-tier run. Every train screen discards them ("no CI credit", land run 47064047407) and nothing tells the owner:
`decide()` in `tools/ci/pr-board.mjs:184` returns `NONE` for any `land` row before the full-tier check two lines
below it. #8259 is the fix for the stacked-train ratchet double count (row 5), so the stall also kept train reds
coming. In the same snapshot four `land` PRs carried a gate description naming a train that had closed 3 to 5 hours
earlier; `land-stall.mjs` finds them but runs only when someone runs it.
Fix: `decide()` returns a `RETRIGGER` action for a `land` row with no full-tier evidence, and `land-stall.mjs` runs on
the orchestrator's LIGHT routine. This extends #8075 batch A (the worker `crosshost-lease-orch-requests` adds
`FOREIGN-LAPSED` for a `land` PR with a red gate; a PR with no ready CI has no red gate, so it is not covered).
Why the ready flip started no run was not found (lens 5, finding 7).

### 2. Defuse the quarantine-expiry midnight red

`tests/unit/flaky-quarantine.test.mjs:42-51` compares each row's deadline with the wall clock, so at 00:00Z on the
expiry day every guards run on every head goes red at once. On 12-03 trains #8317 and #8318 closed red on the
expired `perf-idle-pipeline-churn` row (runs 47009019985, 47019392060) until `e8982aad` deleted it. The next row
(`track-switch-memory`) expires 2026-12-06T00:00Z.
Fix: judge expiry against the base commit's date, not the clock, and have the nightly warn two days ahead so the
row-deletion or fix PR lands first. Before 12-06 someone has to act on that row by hand either way.

### 3. Start the next train when one closes

After a red or stale close the lane sits empty for p50 17 min (up to 27): the build step only has a screen made on
the dead train's head and reports "idle" (run 47038669898 closed #8321; #8322 opened 27 min later). That is about
12.5 lane-hours a week with no train in flight, at 3.9 cars landed per train-hour. Fix: screen onto the tip as soon
as the open train is certain to close, or kick a screen on every close.

### 4. Keep non-suspect cars moving during a bisect

The train after a red train was red again 16 of 42 times (38% against 21% overall), because `bisectAccept`
(`tools/ci/merge-train.mjs:209`) lets fresh cars board the suspect half. On 11-28 five failing bisect trains ran
back to back and eleven unrelated green cars waited about 4.6 h each. Cars that boarded three or more times waited
p50 378 min from `land` to merge against 91 min for one boarding. Fix: the bisect train carries only the suspect
half, and the non-suspect cars ride a parallel train on the tip. The 330 car-hours a week is an upper bound; the
11-28 chain alone is about 50.

### 5. Screen the fold for summed ratchets and never-grow guards

Two kinds of red exist only on the fold, where every car was green alone. Never-grow counts kept outside
`ratchets.json` (the `quitToMenu` count failed 7 trains on 11-28; the `waitForFunction` and skill-ToC lints failed 3
more, runs 46114262274 to 46166672272) are invisible to the screen. And cars each under an absorb line add up past
it: #8317, 20 cars, went red on `eagerCodeBytes` +6,842 B against 5,000 (also runs 46855927805, 47028522616,
47043803824). Fix: the screen runs `ratchets.mjs --base <tip>` on each cumulative fold, and the never-grow counts
move into `ratchets.json`. #8259 fixes the stacked-train half and is waiting (row 1).

### 6. One car's own refusal drops that car, not the train

`trainDisposition` (`tools/ci/merge-train.mjs:965`) treats any gate failure on the train head as red. On #8313 and
#8234 a worker had added an open "watch train #N" Plan item to its own car, the car's plan row refused, and the
whole train closed red and bisected. Fix: when only one car's own rows refused, close stale and leave that car out.
The matching text fix (no open Plan item while riding) belongs to the roles review.

### 7. Close the local-floor gaps

Of 47 sampled CI reds, 8 were guard or ratchet failures that `tooling-fast --changed` covers (runs 46720447185,
46734699348): the floor was not run, or not on the pushed head. Three gaps in the floor itself:
- a CSS-only change selects none of the 18 `tests/unit/css-*` tests (`tools/ci/tooling-fast.mjs:1070`, run
  46819631368; 43 PRs a week touch `css/`);
- about half of unit reds (16 of 34 red unit jobs) are gate-only VM suites the floor never selects; one branch went
  red five times on `ai-field-spread-vm`;
- `tests/unit/tools-runnable-cli.test.mjs:91-94` asserts the mtime of the shared `artifacts/dep-graph.json` while
  three other tests in the same pool rewrite it (failed in the orchestrator's floor at 08:58Z, passes 10 of 10
  alone).
Fix: add the `css-*` tests on any `css/` change; print the VM files pinned to the changed sources as an optional
command; point the `--help` probe at a temp artifacts dir. Requiring a floor verdict for HEAD in the push hook would
cover the 38 a week but is a PROTECTED hook edit and was not replayed per sha, so it is the last step, not the first.

### 8. Stop browser legs once a non-browser job is red

Failed PR runs spent about 520 runner-hours in the week, 44% of it after the first red; in 16 of 21 sampled failed
runs every browser leg was green. The `selected` job deliberately does not wait on `guards` (comment at
`.github/workflows/ci.yml:2735`, which priced this at 4 red runs in 100), so the fix is not a `needs:` edge: each
leg checks the run's jobs before it starts its spec and exits when guards, node suites or sweeps have failed. The
same check trims superseded heads (104 cancelled CI runs a week, 9 of 21 already red when cancelled). The saving
is runner time, which is what queues land jobs at peak.

### 9. Put `land.yml` on a diet

Four separate costs in one protected file:
- four checkouts use `fetch-depth: 0` with no `filter: blob:none` (`land.yml:531,604,1680,1731`): 38 to 129 s each
  against 11 to 18 s for the blobless ones in `ci.yml`; about 80 runner-hours a week and about 100 s on every gate
  (one trial run first for the land-gate leg). `pages.yml:302,427,515` have the same shape (5 to 8 runner-hours and
  about 115 s off each publish, not protected);
- land-gate runs even when the trusted rows already refused or wait on CI (`land.yml:576,587`; 6 of 11 sampled
  legs): about 70 runner-hours;
- retries of non-train PRs, none of which can land alone under train-first: 182 of 203 retry dispatches on 12-02;
  about 60 runner-hours and about 180 runs a day;
- most screens build nothing: about 126 screen and build pairs a day for about 37 trains; about 50 runner-hours.
The run count matters beyond runner time: one Pages publish failed on "API rate limit exceeded for installation"
during a Land burst, and the shared token's budget ran out once during this review.

### 10. Reuse the draft verdict for node suites and sweeps

The ready flip re-runs node suites (`ci.yml:867`) and geometry sweeps (`ci.yml:1306`) that already passed on the
same draft head; guards already reuse it. That is 674 heads a week at 11.2 job-minutes. Meanwhile
`reuse-draft-selected.mjs` hit 0 of 20 sampled ready runs: drafts no longer run browser legs (650f9c917,
`ci.yml:3394`), so its rule 6 (`:73`) always fails, and the tip moves every 36 min, so rule 4 does too. Extend
`reuse-draft-fast.sh` to the two jobs; retire or narrow the selected-leg reuse.

## Next in line

| Improvement | Measured | Owner path | Config |
|---|---|---|---|
| `spec-timings.yml` collects nothing since 12-01 22:32Z: it listens to Pages, and Pages now reuses the PR gate (0 of 11 and 0 of 13 sampled runs fed a sample; two lenses) | about 4.5 runner-h/week for nothing; shard balance drifting (hud-layout planned 1,777 s, runs about 2,600 s) | `.github/workflows/spec-timings.yml:36-50`: also trigger on CI runs from `train/**` | no |
| Pushes after `land`: 13 of 40 sampled PRs moved their head after the label and hold 54% of sampled land-to-merge hours | about 1,000 PR-h/week (estimate; cause unknown) | `tools/ci/land-stall.mjs`: record the head at `land` and why it moved. Measure before fixing | no |
| Train screen fails to fetch `refs/pull/<n>/head` | about 4 reds/week, 45 min of stall each (runs 46925900473, 46929550913) | `tools/ci/merge-train.mjs:884`: fetch the head ref first, with retry | PROTECTED |
| Land API timeouts and a status-post race fail runs | about 6 reds/week (runs 46035215431, 46406523734) | retry and backoff on `land.yml`'s `gh api` calls | PROTECTED |
| A PR's own test file forces the full guards floor | 15.1 against 5.2 runner-min; about 90 runner-h/week (estimate, n=14) | `GUARDS_FULL_PATHS`, `tools/ci/tooling-fast.mjs:1246` | ROUTINE |
| `hud-layout.spec.js` is the costliest routed spec and the top flake-tally item | 4 oversize legs, about 35 runner-min, in 9 of 20 ready runs | split by profile, or move `__apex`-only cases to the Node VM | no |
| Eight jobs failed then passed on a re-run and none is in `flaky-quarantine.json` (hud-layout 1of4 and 4of4, photo-studio-conditions, boot-guard, terrain-over-road 2of3, car-effects, node `vm-b1`, guards tooling C) | about 8 hidden reds/week (rule 9) | name them in the PRs; quarantine by name | no |
| Pages re-gates an already-gated tree when a push carries several unpublished commits | 4 of 30 sampled runs; about 160 runner-h/week (estimate, mostly the old regime) | `.github/workflows/pages.yml:174-185` | no |
| A lost push event left `41e8e29c` (#8260) undeployed 129 min until a hand dispatch | about 1 h/week | a "live sha is not the tip and no run on the tip" step on a schedule | PROTECTED if in `land.yml` |
| Revert-first on a red tip (tip-alarm opens the revert PR) | 14.5 h/week red before train-first; 0 since 12-01 in a 2.3-day sample | `tip-alarm.yml`, `tools/ci/merge-gate.mjs:207-231`. Re-measure in two weeks before building | PROTECTED |
| GitHub drops crons: flake-tally ran 58 of 91 expected | 4 to 6 h gaps in base-red detection | an event trigger instead of a tighter cron | no |
| Cross-host duplicate work: Codex and Cursor both took the same issues (#8264, #8267, #8270 duplicated #8276, #8281, #8300) | about 12 session-hours an episode | dispatch refuses an issue with an open `Closes #n` PR or a live claim (`tools/ci/open-pr.mjs`) | no |
| Tool text drift found by the roles review | `deploy.mjs:845-878` still prints "Merge Desk arms MERGE"; `ci-watch.mjs:659` says `version.json`'s apex-sha; `open-pr.mjs:70` rejects `--lane grok`; `status-board.mjs:119-145` and `child-health.mjs:140` disagree with the orchestrator brief | `tools/ci/*.mjs` | no |

## Sent to the roles and skills review

The sibling review (`docs/archive/notes/ROLES-SKILLS-REVIEW-2026-12-03.md`, headings "Roles: cross-host" and "Roles: seams")
owns the fixes for these; the measurements are in the lens 8 report.

- Re-owning on lease lapse alone: 15 of 59 adoptions in 22 h were on green, queued `land` PRs (82 adopts and 15
  releases on 57 PRs in 32.5 h).
- Session-cap hand-off churn: #8151 went through 6 release and adopt cycles in 13 h.
- #7854 carries 141 of 600 repo comments in 32.5 h; at least 40% are acks or relays.
- A retired "ready cap" still acts from a prompt outside the repo: #8294 was flipped back to draft twice
  (2026-12-02T22:51Z and 2026-12-03T00:28Z).
- No open Plan item while a car rides a train (the text half of row 6).

## Evidence from #7854

Read at 09:05Z, read-only. The orchestrator asked Grok/DAD for friction rows at 08:43Z (issuecomment-7372664616);
none were posted by then, so none are folded in. The thread's own triage supports rows 1, 2 and 5: the five red
trains between 01:08Z and 06:15Z on 12-03 were the expired quarantine row, the summed `eagerCodeBytes` ratchet and
one real golden failure (issuecomment-7370883759); #8259 and #8263 had no ready-tier CI (issuecomment-7372120504);
#8281 and #8296 were too broad for the screen, which the in-flight merge-train worker is changing.

## Not measured

- The account's runner concurrency limit and repo variables (the proxy returns 403), so the saturation finding
  rests on job-level queue waits.
- Why the ready flips on #8259 and #8263 started no CI run.
- Why heads move after `land` (13 of 40).
- The `retest` refusal reasons in land-gate (they are in job summaries the REST API does not return).
- Pages gate reuse after 12-01 beyond two sampled runs: the API budget ran out before a second sample.
- `test:guards` wall time in the pre-commit hook (about 323 s of serial file time, not timed).
- The `land.yml` run list covers 1,300 of 10,672 runs; 8 runs returned HTTP 502 on the jobs endpoint.

## Evidence: the eight lens reports

Each lens report (measured rows with their queries and run ids, findings, what it could not measure) is a comment
on PR #8353, because a note is capped at 40 KB. Raw TSVs and log tails stayed in the review session and are not kept.

| Lens | Report |
|---|---|
| 1. Deploy-branch git history | [issuecomment-7373200679](https://github.com/brycejmurrin/f1-game/pull/8353#issuecomment-7373200679) |
| 2. Workflow inventory | [issuecomment-7373201221](https://github.com/brycejmurrin/f1-game/pull/8353#issuecomment-7373201221) |
| 3. Actions run statistics | [issuecomment-7373201639](https://github.com/brycejmurrin/f1-game/pull/8353#issuecomment-7373201639) |
| 4. Red and cancelled run causes | [issuecomment-7373202054](https://github.com/brycejmurrin/f1-game/pull/8353#issuecomment-7373202054) |
| 5. land.yml and the merge train | [issuecomment-7373202621](https://github.com/brycejmurrin/f1-game/pull/8353#issuecomment-7373202621) |
| 6. Test tiers and selection | [issuecomment-7373203203](https://github.com/brycejmurrin/f1-game/pull/8353#issuecomment-7373203203) |
| 7. Pages deploy | [issuecomment-7373203618](https://github.com/brycejmurrin/f1-game/pull/8353#issuecomment-7373203618) |
| 8. Agent PR lifecycle | [issuecomment-7373204118](https://github.com/brycejmurrin/f1-game/pull/8353#issuecomment-7373204118) |
