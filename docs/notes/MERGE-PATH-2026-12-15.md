# Merge path, one week of option A (2026-12-15)

Kind: measurement · Re-measure-by: 2027-01-15

Summary: over the 7 days ending 2026-12-15 03:00Z, the merge path met phase 5's targets (#6913).
- The busiest 24 h merged 11.25 PRs/h (target ≥ 8).
- Red tip was 0.9 % of the clock (target ≤ 3 %).
- A car's land→merge p50 halved, from 120 to 59 min.
- After a train merged, the next train was open in a p50 of 0.8 min (target < 3).

No car's ready run changed the verdict of its green draft run on the same head (0 of 981). That is M2, reported
for Bryce's adopt/keep call. The one miss is the slowest VM shard: vm-b1 runs 16 min at p50 (target ≤ 13), filed as #12169.

Task: #7109 rows M1-M5 (planner comment issuecomment-7537126251, M5 issuecomment-7541125585). Every number here
was read once, at deploy tip `ad35cef6`, by TASK measure-merge-path.

## Window and method

- **Window:** 2026-12-08T03:00Z → 2026-12-15T03:00Z (168 h). It starts 6 min after #9176 merged, which opened the
  option-A week.
- **M1:** `fetchMergePath(token, { hours: 168, now: 2026-12-15T03:00Z, runInventoryPageBudget: 600 })`, then
  `reduceMergePath` from `tools/ci/process-dashboard.mjs`. These are the nightly's own reader and reducer at a
  7-day window (the nightly reads 72 h). The 72 h page budget (80) is too small for 7 days. A one-off fetch hook
  retried proxy resets, which the reader's own retry does not catch (#12170).
- **Rolling 24 h and M4:** taken from the same input. "Queue depth" at time t is the number of PRs that had
  `land` at t and merged later. PRs that never merged are not counted, so the depth is a lower bound.
- **M3:** for each train PR's head sha, `actions/workflows/ci.yml/runs?head_sha=…`, then `actions/runs/<id>/jobs`.
  A shard's time is its job's `started_at` → `completed_at`.
- **M2:** for each car merged in the window, the PR's last `ready_for_review` timeline event splits the
  `pull_request` ci.yml runs on its merged head. A run created before that event is a draft run; a run created
  after it is a ready run.
- **M5:** `land.yml` schedule runs since 2026-12-09 03:10Z; each run's `merge train screen` job log, grepped for
  `(memo)`.

## M1: phase 5 (#6913)

| Row | Before (#6913, 2026-11-26) | Now (7 d) | Phase-5 target | Verdict |
|---|---|---|---|---|
| Car land→merge | p50 120 min | p50 59.0, p90 271, max 1047 min (n 1126) | — | halved |
| Direct land→merge | p50 30.6 min | p50 90.5, p90 208.8 min (n 3) | — | nearly every PR is a car now |
| Train PR created→merged | — | p50 21.2, p90 27.2, max 66.7 min (n 298) | — | — |
| Merges/h, whole week | 4.33 | 6.72 (1129 PRs) | — | — |
| Merges/h, busiest 24 h | — | **11.25** (270 PRs from 2026-12-10 10:00Z) | ≥ 8 | **met** |
| Red tip | — | **92.6 min = 0.9 %**, one interval | ≤ 3 % | **met** |
| land.yml runs per merge | ≈ 8.3 | 7.7 (10950 ran of 18809 started; 827 cancelled) | — | slightly down |
| `Land retry` per merge | 572 / 343 ≈ 1.7 | 0.6 (911) | — | down |
| Train red rate | 7 of 46 (15 %) | 40 of 365 (11 %); 298 merged, 27 stale | — | down |

Merges per day, each 24 h from 03:00Z (car p50 land→merge in brackets):
- 12-08: 3.08/h (59 min)
- 12-09: 8.29/h (61)
- 12-10: 10.21/h (67)
- 12-11: 8.38/h (232)
- 12-12: 6.79/h (36)
- 12-13: 3.58/h (39)
- 12-14: 6.71/h (139)

This note does not split the quiet days (12-08, 12-13) into "less `land` traffic" and "slow trains". On 12-14
the car p50 was 139 min, and the queue peaked at 64 waiting cars that day.

Phase 5's third target is "no gate row changed". This task changed no code, so it holds. Retuning `TRAIN_MAX` or
`TRAIN_IDLE_MIN` is not indicated: the red rate fell and throughput is above target.

## M2: does a car's ready run change its green draft's verdict? (#8583 Research A row 1)

**0 of 981.** Across the 1126 cars of the 298 trains merged in the window, no ready run turned a green draft red.

| Class (car's merged head) | Cars |
|---|---|
| Green draft run, then a green ready run | **981** |
| Green draft run, then a red ready run (verdict changed) | **0** |
| No draft run on the merged head (pushed or synced after ready, or > 100 timeline events) | 143 |
| Draft run not green (cancelled), ready run green | 2 (#10129, #10924) |

- Every one of the 981 had exactly one ready run, and it concluded `success`.
- Two cars (#10281, #11449) first errored on a proxy reset. Re-read by hand, both are green → green, and they are
  counted above.
- **Caveat:** `conclusion` is the run's latest attempt, so a red first attempt that a re-run turned green would read
  as green here. Run attempts were not read per car. merge-gate refuses such a green (steward §Red 4), so a car like
  that could not have merged on that run.
- Raw rows: `scratch/merge-path/m2.json` in the measuring session, not committed. The script is described under
  §Window and method.

Report only. Whether to board on the draft run (adopt) or keep the ready run is Bryce's choice: it changes what
proves a car, and `merge-gate.mjs` is PROTECTED.

## M3: slowest VM shard on train CI runs (#9340 row 4)

Target ≤ 13 min on three train runs. **Missed: #12169.**

| train PR | ci.yml run | vm-b1 (min) | slowest shard |
|---|---|---|---|
| #12078 | 49398486232 | 20.6 | vm-b1 |
| #12089 | 49405332368 | 20.4 | vm-b1 |
| #12092 | 49407371992 | 14.2 | vm-b1 |
| #12095 | 49412331475 | 13.4 | vm-b1 |
| #12096 | 49414611648 | 15.8 | vm-b1 |
| #12097 | 49419093723 | 20.0 | vm-b1 |
| #12098 | 49420901815 | 12.0 | vm-b1 |
| #12101 | 49431063019 | 10.6 | vm-b3 (11.1) |
| #12100 | 49428730846 | 16.3 | vm-b1 |
| #12112 | 49439383373 | 19.7 | vm-b1 |

- vm-b1 p50 is 16.1 min and its max is 20.6 min. Only 2 of the 10 runs are ≤ 13 min.
- On #12123 and #12142, vm-b1 ran 0.5 min, so those runs are not counted.
- On two 20-min jobs (152041772360, 152114764507), the `Pure-node unit suites` step alone took 1208 s and 1174 s.
- The other shards finish in about 2 to 11 min.

## M4: merge to next train (#9340 row 5, #9503 rec 3)

M4 was due because #9533 m3 merged in PR #9619 (`merged_at` 2026-12-09T03:09:14Z).

| Row | Value | Target | Verdict |
|---|---|---|---|
| Merge → next train opened, last 24 h | p50 **0.8 min**, p90 42.3, n 37 (20 of 37 under 3 min) | p50 < 3 min | **met** |
| The same, at merges with ≥ 10 cars queued | p50 0.0, max 6.4 min (n 16) | — | — |
| Train-to-train spacing (created), ≥ 10 cars queued, last 24 h | p50 15.0, p90 33.6 min (n 32) | — (report) | — |
| The same over 7 d | p50 19.4, p90 36.7 min (n 179); all trains p50 20.1 | — | — |

- With a deep queue, the next train is almost always already stacked when a train merges (0 min).
- The long gaps (42 to 245 min) are hours with an empty or all-red queue.
- On the last 24 h, the queue was ≥ 10 deep 40 % of the time (10-minute samples: p50 5, max 64).

## M5: memo-hit fold cost (#9451)

Screen job 152193089812 (land.yml run 49441117189, 2026-12-15 01:58Z) read 196 memo folds.
- **The hit:** `[03:17] ok #12017 5f95805c (memo)` landed 3.3 s after the previous verdict. Before #9619 a hit
  cost about 35 s.
- **No retest:** the log has no `retest` line.
- **Hit rate:** 1 of the 3 screens read had a hit.
- Posted on #9451 (issuecomment-7721999693). #9451 was already closed.

## Follow-ups

- #12169 (`perf`): bring vm-b1 to ≤ 13 min. The M3 miss.
- #12170 (`bug`): `ghJson` does not retry curl's `Connection reset by peer`. Found while reading this window.
