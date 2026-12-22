# Merge-train throughput, 2026-12-03

Kind: measurement · Re-measure-by: 2027-01-15

Decision: Bryce, orchestrator chat 2026-12-03 08:45Z, asked "how do we fix trains to merge all" and picked "Launch now" for this fix. These files are the gate's import closure (PROTECTED), so his own `config-ok` tap on the final head is still required.

Summary: at 08:40Z 12 PRs carried `land` and train #8347 carried 2. Four changes to `tools/ci/merge-train.mjs`, plus the shared retest plan in `tools/ci/merge-gate.mjs`. No threshold moved: `RETEST_REFUSE_MS` (336 s), `STALE_MAX`, `RETRY_MAX` and the retry caps are unchanged.

## 1. Screen bound: the tip side is read from git

**Before.** `retestBound` treated the tip side as reaching every file. A car's whole unit selection counted against the gate's 336 s line. So a broad car could ride only as the first car of a train, one per train. Screen run 47064047407 (08:13Z) logged `#8281 RED retest bound ~800 s ... newer tip every file, the PR 578` and `#8296 RED ~591 s ... 300`.

**After.** The screen gives the bound the tip side the retest row will actually meet. That row compares the deploy tip with the train's own CI run, so its tip side is whatever lands after that run:
- **Fold onto the deploy tip:** nothing. The train's CI runs on that very tip.
- **Fold stacked on running train N:** N's own diff (its manifest base to its head). That is the merge the stacked train's row meets, and `sameMergeTree` usually credits it.

The bound plans this tip side with `retestSelect`, and `retestOnMerge` now uses the same function. So the screen's bound and the row's plan are one function on the same inputs. A unit test pins it: for the same tip and PR paths, the row refuses for breadth exactly when the bound passes the line. If the manifest or the diff cannot be read, the bound falls back to "every file".

A first cut followed the brief literally and used each car's merge base up to the fold base. That counted every unit test the tip had touched since the car branched, and the train's own CI already runs those. On 85f2ecbf it read both cars at ~600 s, so both would have been refused. It was in this PR's first commits (01208d2c) and was replaced before the PR landed.

Measured on the deploy tip `85f2ecbf` with the gate's real selection and the committed timings (`scratch/bound-before-after.mjs`, `scratch/bound-stacked.mjs`):

| fold | before | after |
|---|---|---|
| #8281 (6 paths) as a later car onto the tip | 579 files ~579 s, refused | 1 file ~0 s, rides |
| #8296 (86 paths) as a later car onto the tip | 31 files ~122 s | 0 files ~0 s |
| #8281 stacked on a train N = #8296 | 579 files ~579 s, refused | 32 files ~122 s, rides |
| #8296 stacked on a train N = #8281 | 31 files ~122 s | 32 files ~122 s |

At the 08:13Z screen (run 47064047407), #8281 read ~800 s and #8296 read 300 files ~591 s, as later cars in a larger fold. The tip has moved since, and so have the timings.

**Unmeasured slow files.** The orchestrator reported this at 09:13Z. #8279's 09:00Z gate (run 47069978209) refused its retest row because `tests/unit/ai-field-spread-vm.test.mjs` was SIGKILLed at the 300 s per-file cap (`RETEST_FILE_TIMEOUT_S`). That file declares a 600 s test and has no committed timing, so the estimate counted it as 0. 695 of the 1,599 unit files have no committed timing (the gate-only suites). A blanket floor would refuse almost every car. Instead, `gateEstimate` now reads such a file's declared per-test `timeout`. When it is past the per-file cap, the file costs that declared timeout (600 s for this one), so the screen and the row both refuse the file for breadth rather than run into the kill. No threshold changed. The number is the file's own.

**Residual.** A tip merge the screen cannot know of, such as a PR landing alone mid-train, can still make the train's retest row refuse for breadth. The train then closes `stale`, as before, with no bisect. The next train is built on that tip, so its own CI covers that merge.

## 2. Fail-fast (#8075 row 5)

On `--build`, a train whose newest ci.yml run is still in progress now closes red when a failed job cannot be explained by a quarantined spec. That covers three cases: a set-up step failed, tooling-fast reported a unit failure, or the job's log names no quarantined spec (`failFastJob`). A job that fails on a quarantined spec, or whose log cannot be read, waits for the run to end. The run itself is not cancelled; run acts are the orchestrator's.

## 3. Quarantine-aware cause (#8075 row 4)

A red closes `stale` with cause `quarantine` when every failed spec is in `tests/data/flaky-quarantine.json` (rows not past `expires`) and every failed job is one of those specs' jobs (`quarantineCause`). There is no bisect, and the cars re-board. The specs keep riding the next train, so a car's real red recurs there. The same signature twice in a row counts as the cars' red.

## 4. Culprit comment (#8075 row 6, the merge-train part)

On a red close, each car PR gets one comment. It names the first failed job, its first failing unit test (or the first failed spec), and the run link (`firstFailure`). A gate red names the gate's line instead. A `stale` close, including every non-car cause, posts no culprit comment.

## Re-measure (2026-12-18)

Measured 2026-12-18 ~01:30Z from the closed-PR REST list (`gh api repos/…/pulls?state=closed`, newest 600, which reaches back only to 2026-12-15T07:38Z), so the window is 65.5 h, not the week asked for. Train = head ref `train/…`; cars = the PR numbers in the ref.

| Measure | 2026-12-03 | 2026-12-18 | Status |
|---|---|---|---|
| Trains opened | 22 merged + 4 red (a day) | 165 in 65.5 h: 111 merged, 54 closed unmerged (33 %) | re-measured |
| Cars per train (median) | 3 | 4 (merged trains also 4) | re-measured |
| Cars merged by trains per hour | ~5.4 PRs/h (all merges) | 464 cars in 65.5 h = 7.1/h | re-measured; not the same denominator (the 12-03 figure counts every merge) |
| Train open → merge | 30 min median | 19 min p50, 26 min p90 | re-measured |
| Non-train PRs merged in the window | n/a | 414 | re-measured |
| Land stalls at 01:30Z 12-18 | 22 `land` PRs unmerged, 17–353 min | `land-stall.mjs`: 23 stalls, all "merge gate waiting 1–2 h", 0 stale-gate, 0 queued; ~48 open `land` PRs | re-measured |
| `retest-broad` stale closes, screen refusals for breadth (`retest bound ~` lines) | not counted then | **not re-measured**: needs the screen logs of ~165 runs, which this container's REST budget cannot page; the closed-unmerged share above is the upper bound on all stale and red closes together | not re-measured |
| First failed job → close wall time | unknown | **not re-measured**: needs per-train job timings | not re-measured |

Reading: trains are larger and faster than on 12-03, but a third close unmerged, and the `land` queue is still deeper than the pipeline drains. The cause split of those 54 (red, stale, quarantine) is open. Next re-measure: 2027-01-15, with the screen-log counts.

After a week of trains: cars per train, how often the screen refuses for retest breadth (`retest bound ~` lines in the screen logs), stale closes on `retest-broad`, and wall time from a train's first failed job to its close.
