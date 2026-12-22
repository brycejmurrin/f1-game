# Merge system stall audit — 2026-12-08

Kind: measurement · Was due: 2026-12-22

Archived 2026-12-21 (#14323), not re-measured: a finished one-window audit that nothing live cites by path. The figures keep their original date.

Refs #8584. Where the MERGE SYSTEM (Actions runs, the train, git) lost time, the machine side only. Window:
2026-12-05T18:00Z to 2026-12-08T18:30Z (72 h); cadence rows cover 7 days. This note only reports: every fix is a
proposal. Rows already in `docs/archive/notes/agent-friction-2026-12-08.md` (R1), the round-2 note on PR #9422 (R2), #9427
and #9184 are cited where they recur, not re-diagnosed.

## Method

- One paging script per stage, saved under `artifacts/tmp/stall/` (not committed): 23,846 workflow runs
  (2026-12-01T18:00Z on), 1,165 PRs, 696 PR timelines, the logs of 573 `land.yml` train runs, and job lists.
- The job list covers the first 2,200 of 4,288 runs wanted (run order, about 12-05T18:00Z to 12-07T23:00Z). Rows that
  rest on it say so and are INFERRED.
- "car-min" is one PR waiting one minute. "runner-min" is summed job duration. Times are UTC.
- A train is a PR whose head is `train/<stamp>-<cars>`; a car is merged when its train PR merges.

## Ranked losses

| # | Loss | Lost in window | Evidence | Mechanism | Smallest fix (file) | Conf. |
|---|---|---|---|---|---|---|
| 1 | Screen jam, 12-08 05:00-12:00Z: 30-45 boardable cars behind one 20-car screen | 8,736 car-min over the 63 min median for the 72 PRs labelled in that span (land→merge median 137 vs 50-55 the day before); 239 screen-min thrown away | 17 screens whose verdict no build used, 14 on 12-08: 48009935526 (25 min, 20 green), 48028742972 (26), 48040068968 (22), 48019529374 (22), 47970194263 (20), 48029208887 (20), 48050288559 (18) | The fold costs 61-66 s per car whatever the car (median 1,054 s for 11+ cars, max 1,542 s). A train opened by another run during those minutes makes the build print `the screen was not stacked on its head … nothing stacked` (merge-train.mjs:2723) or `stacked on train #N, which is no longer running`, and the next screen starts from zero: the memo misses because its key carries the tip (#9427 side finding) | Key the screen memo on the car head and the fold parent's tree, not the tip (`tools/ci/merge-train.mjs` `screenFold`, line 1043), so a discarded or repeated screen costs seconds; then let the build re-screen onto the running head in the same run | MEASURED loss, INFERRED fix |
| 2 | Trains that closed unmerged | 2,706 car-min aboard 19 trains (101 car-rides): red 1,513 (66 rides), stale 1,193 (35 rides); about 3,800 runner-min of train CI | Red: #8801, #8825, #8829, #8901, #8910, #9181, #9316, #9354 (18 cars), #9364 (5 cars, 43 min). Stale: #9104 (14 cars, 52 min; #9073 and #9088 moved), #9134 (#9117 moved), #9342 (19 cars; #9319 moved) | One red job on the train head closes every car; the bisect halves (4 trains, 20:26-21:58Z 12-06, to isolate #8887 and #8896). A push to one car aboard stales the whole train: #9184 3b recurs 3 times. 4 of the 10 red heads whose jobs were read failed `Structural guards`, which the screen's fold guards did not catch | Refuse a push to a branch aboard an open train in the push guard (`.claude/hooks/bash-guard.py`, reading `pr-board`); add the failing structural-guard groups to `FOLD_GUARDS` (`tools/ci/merge-train.mjs`) once row 1 makes the screen cheap | MEASURED loss, INFERRED fix |
| 3 | Human `config-ok` waits on cars already labelled `land` | 4,043 car-min on 5 PRs (#8809 1,250, #8859 1,163, #8857 583, #8992 548, #8971 499); 27 train builds idle with config rows only | Build logs: 53 `config` drop rows on idle builds; 94 more on builds that opened a train | R1 §4 (a sync voids `config-ok`) recurs: #8992 and #8971 needed a fresh tap after a sync | R1 §4's fix; nothing new here | MEASURED |
| 4 | Clean boardable car, no train open, no train started | 3,530 car-min over 106 cars (median 10, p90 75); 30 cars waited over 60 min | Worst: #8869 348 min (row 5), then the 12-08 07:00-11:00Z cluster #9353 181, #9357 131, #9362 92, #9322 91 (row 1) | A PR event runs gate jobs only; the gate's kick fires for `ci=TRAIN and no train in flight` (land.yml:678, 1314). Otherwise the starters are a deploy push, a Pages success and the `17,47` cron (land.yml:174). 38 cars waited 5-15 min, which is the kick plus screen; the tail is rows 1 and 5 | None beyond rows 1 and 5; re-measure after them | MEASURED loss, INFERRED split |
| 5 | Broad-car lane deadlock, 12-06 10:10-15:52Z | 1,339 car-min (#8853 473, #8869 458, #8878 408); 17 idle builds | Run 47654332608: screen `broad-car lane: #8853 … rides a 1-car train`, build `idle … too few cars` | #9184 row 1, already fixed (merge-train.mjs:1395-1400) | Done; listed so the window total is honest | MEASURED |
| 6 | Conflicts with the tip | 26 PRs dropped by a conflict row (91 rows); 62 merged PRs synced at least once (84 sync merges: 46 once, 11 twice, 4 three times, 1 four times); each sync is a new head and one more CI run (about 24 runner-min, 9 min wall) | Top files: `tests/unit/apex-tools-mcp-agents.test.mjs` 5 PRs, `docs/AGENT-SURFACE.md` 3, `tests/unit/apex-tools-mcp-contract.test.mjs` 3, `tools/mcp/apex-harness-sessions.mjs` 3, `docs/agent-output/policies.js` 3; runs 48067164737 (#9321), 47800493331 (#8971, #8992) | Hand-maintained rosters that every MCP tool PR appends to. `tests/data/ratchets.d` had 452 commits touching it (198 adds, 82 deletes) and ZERO conflict rows: fragments work | Give the MCP tool roster the fragment treatment (`tools/mcp/` registry, `tests/unit/apex-tools-mcp-*.test.mjs`) | MEASURED loss, INFERRED fix |
| 7 | 2-car minimum holds a lone green car | 15 idle builds with exactly one green car; #8971 waited 91 min (12-07 11:19-12:50Z), #8895, #8775, #8778, #9394, #8972 5-16 min each | Build logs `idle — cars=#N … too few cars` | A single car rides only as an orphan, a lane car or under a bisect cap (merge-train.mjs:1376-1440) | Let a lone green car board after N minutes alone (one constant in `planTrain`) | MEASURED loss, INFERRED fix |
| 8 | Train CI green to train merged | 543 min over 105 trains (median 3.8, p90 6.2, max 69) | Train PR timelines against each train's ci.yml run | The `arm` job waits on a `workflow_run` hop after CI ends | Not worth a change at the median; look at the max only | MEASURED |
| 9 | Tip reds | Pages `startup_failure` 48098914892 (15:52Z 12-08): 93 min to the next live build (48115471055); `Tip sweep` red 3 of 9 runs (47980423123, 47995856168, 48072306034), green again only at the next sweep, 121-241 min later | Runs listed; 5 `startup_failure` runs 12-07 19:22-19:32Z (land.yml 47901022211, 47901016464, 47900658999, 47900243494; ci.yml 47900398020) | R2 row 12 recurs (no fixer for 32 min). The sweep's 2 h cadence is the time-to-green floor for its own reds | R2 row 12's fix; dispatch one sweep when a tip-fix PR merges | MEASURED loss, INFERRED fix |
| 10 | `land.yml` run volume | 7,095 runs in 72 h, about 20 per merged PR, 5,095 wall-min: 4,740 `pull_request_target` (2,985 skipped), 1,308 `workflow_run`, 446 `Land retry`, 348 `Land stale sweep` (219 cancelled by replacement, designed), 144 cron | `runs.json` counts; `pr-ci-relay` adds 1,203 runs, 1,116 skipped | Every label, CI completion and comment event starts a run that mostly decides to do nothing | Path and label filters on the `pull_request_target` trigger (`.github/workflows/land.yml`) | MEASURED loss, INFERRED fix |
| 11 | CI runs cancelled or doubled | 36 cancelled PR runs: 18 by a push over a live run (119 min lost), 16 by the ready flip or a same-sha restart (56 min, designed), 2 by a close; 398 head shas ran CI twice (draft tier, then ready) | Re-runs: 2 only (47998571543, 48025310890) | `ci-pr-<n>` is cancel-in-progress; D-046 already forbids the push | None; the rule holds (18 breaches in 1,077 runs) | MEASURED |

Queueing is not a loss: job queued-to-start is median 0-0.2 min for every job (p90 0.3; the split browser shards
p90 5-6 min, max 13), and the two train jobs wait p90 0.1 min in their concurrency groups (max 6.2). Pages is
median 4.9 min, p90 7.4, 103 of 104 green.

#9427 (the lost train) occurred ONCE in the window, the filed case: of 83 Pages-pass screen dedupes, one credited a
push run (48120542561) whose build had not succeeded.

## PR lifecycle (359 merged PRs, trains excluded)

| Gap | Median (min) | p90 | Max | Sum |
|---|---|---|---|---|
| first commit → draft opened | 2 | 19 | | |
| opened → ready | 18 | 86 | 1,973 | |
| ready → `land` | 0 | 14 | | |
| `land` → boardable (ready CI green) | 5 | 15 | | |
| `land` → first train carrying it | 33 | 106 | 1,240 | 21,897 |
| first train → the train that merged it | 0 | 95 | | 8,558 |
| merging train opened → merged | 24 | 28 | 89 | |
| `land` → merged | 63 | 247 | 1,250 | 38,774 |
| merged → Pages live | 5 | 6 | 93 | |
| first commit → live | 124 | 406 | | |

Trains ridden per PR: one 282, two 66, three 8, four 2 (21% rode more than one). 44 PRs took a commit after `land`;
10 lost `land` at least once. CI per PR: median 2 runs and 20 wall-min, p90 4 runs and 36.

The 10 slowest, `land` → merged:

| PR | Minutes | Dominant gap |
|---|---|---|
| #8809 | 1,250 | `config-ok` wait (row 3) |
| #8859 | 1,163 | `config-ok` wait (row 3) |
| #8896 | 593 | 3 trains; alone in a red train (row 2) |
| #8857 | 583 | `config-ok` wait (row 3) |
| #8887 | 572 | 4 trains, the 12-06 bisect (row 2) |
| #8992 | 548 | fresh `config-ok` after a sync, conflict (rows 3, 6) |
| #9336 | 502 | `config-ok` wait (row 3) |
| #8971 | 499 | fresh `config-ok`, conflict, lone car (rows 3, 6, 7) |
| #8853 | 473 | broad-car lane deadlock (row 5) |
| #8869 | 458 | broad-car lane deadlock (row 5) |

## Trains (72 h)

- 125 opened, 105 merged, 19 closed unmerged, 1 open at the cut (#9428). 31 were stacked on a running train.
- Cars per merged train: median 2, p90 10, mean 3.8. Opened → merged: median 21 min, p90 26, max 89. Train CI:
  median 17 min, p90 20.
- Runner cost (job sample): a train CI run is median 202 runner-min (p90 357), a PR CI run 18 (p90 46). Scaled to
  the window that is about 25,000 runner-min of train CI and 26,000 of PR CI, near 150 runner-min per merged PR
  with `land.yml` and Pages. INFERRED from half the runs.
- Critical path of a PR run (median 9.3 min, p90 14.3): `Renderer specs on a real GPU` (11.5 median, 13.6 p90),
  then the `hud-layout` shards (9 min plus up to 5 queued) and `Pure-node unit suites` (p90 10.8).
- 2,080 of the window's 4,353 minutes had no train open.

## Cadence (UTC day; 12-01 and 12-08 partial)

| Day | Trains opened / merged / closed | Cars merged | Cars per train | Open → merge median | ci.yml runs (red, cancelled) | ci.yml wall-min | land.yml runs | Pages runs |
|---|---|---|---|---|---|---|---|---|
| 12-01 | 15 / 10 / 5 | 49 | 4.9 | 21 | 112 (11, 5) | 1,445 | 592 | 9 |
| 12-02 | 37 / 23 / 14 | 105 | 4.6 | 33 | 392 (50, 7) | 7,180 | 2,327 | 25 |
| 12-03 | 37 / 27 / 10 | 132 | 4.9 | 30 | 384 (39, 10) | 6,797 | 2,438 | 27 |
| 12-04 | 44 / 31 / 13 | 139 | 4.5 | 24 | 456 (38, 6) | 5,971 | 3,010 | 30 |
| 12-05 | 21 / 17 / 4 | 32 | 1.9 | 20 | 88 (5, 1) | 870 | 497 | 16 |
| 12-06 | 38 / 29 / 9 | 97 | 3.3 | 19 | 299 (14, 12) | 2,889 | 1,547 | 31 |
| 12-07 | 46 / 43 / 3 | 140 | 3.3 | 22 | 454 (16, 21) | 3,892 | 2,627 | 41 |
| 12-08 | 36 / 29 / 6 | 154 | 5.3 | 23 | 424 (17, 3) | 4,019 | 2,762 | 33 |

`land` → merged by the hour the label landed: 12-06 median 68 (p90 292), 12-07 median 50 (p90 148), 12-08 00-05Z
median 55, 12-08 05-12Z median 137 (p90 309), 12-08 12Z on median 83.

## Not measured

- Job lists for runs after about 12-07T23:00Z: the red-train job names for the eight 12-08 red heads, and the
  runner-minute totals, rest on the earlier half.
- Why each `Tip sweep` went red (row 9), and which red trains were flakes rather than a car's fault.
- Row 4's split between kick latency and rows 1 and 5 is by inspection of the worst cases, not per car.
