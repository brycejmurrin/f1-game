# Merge-train throughput, 2026-12-03

Kind: measurement · Re-measure-by: 2026-12-17

Decision: Bryce, orchestrator chat 2026-12-03 08:45Z, asked "how do we fix trains to merge all" and picked "Launch now" for this fix. These files are the gate's import closure (PROTECTED), so his own `config-ok` tap on the final head is still required.

Summary: at 08:40Z 12 PRs carried `land` and train #8347 carried 2. Four changes to `tools/ci/merge-train.mjs`, plus the shared retest plan in `tools/ci/merge-gate.mjs`. No threshold moved: `RETEST_REFUSE_MS` (336 s), `STALE_MAX`, `RETRY_MAX` and the retry caps are unchanged.

## 1. Screen bound: the tip side is read from git

**Before.** `retestBound` treated the tip side as reaching every file. A car's whole unit selection counted against the gate's 336 s line. So a broad car could ride only as the first car of a train, one per train. Screen run 47064047407 (08:13Z) logged `#8281 RED retest bound ~800 s ... newer tip every file, the PR 578` and `#8296 RED ~591 s ... 300`.

**After.** The screen gives the bound a tip side: for each car in the fold (kept cars and the new car), the paths the fold base gained since that car's merge base (`foldTipSide`). The bound plans those paths with `retestSelect`. `retestOnMerge` now uses the same function, so the screen's bound and the retest row's plan are one function on one set of inputs. A unit test pins it: for the same tip and PR paths, the row refuses for breadth exactly when the bound passes the line. If any git read fails, the bound falls back to "every file".

Measured on the deploy tip `b4587201`, with each car as a non-first car. The gate's real selection and the committed timings were used (`scratch/bound-before-after.mjs`):

| car | head | PR paths | tip side | before | after |
|---|---|---|---|---|---|
| #8281 | 5c818d41 | 6 | 270 paths | 579 files ~800 s, refused | 85 files ~50 s, rides |
| #8296 | d40d05bc | 86 | 270 paths | 31 files ~211 s | 84 files ~50 s |

The 270-path tip side widens the union selection, so the row re-tests only the touched `tests/unit` files. The bound estimates those files too, because the row still runs them against its timeout. At 08:13Z, #8296 read 300 files (~591 s) as a later car in a larger fold. The numbers above measure it alone on the fold.

**Residual.** A tip merge that lands after the screen and was unknown to it can still make the train's retest row refuse for breadth. The train then closes `stale`, as before (no bisect). The next train is rebuilt on the new tip, and that merge is in its cars' tip side.

## 2. Fail-fast (#8075 row 5)

On `--build`, a train whose newest ci.yml run is still in progress now closes red when a failed job cannot be explained by a quarantined spec. That covers three cases: a set-up step failed, tooling-fast reported a unit failure, or the job's log names no quarantined spec (`failFastJob`). A job that fails on a quarantined spec, or whose log cannot be read, waits for the run to end. The run itself is not cancelled; run acts are the orchestrator's.

## 3. Quarantine-aware cause (#8075 row 4)

A red closes `stale` with cause `quarantine` when every failed spec is in `tests/data/flaky-quarantine.json` (rows not past `expires`) and every failed job is one of those specs' jobs (`quarantineCause`). There is no bisect, and the cars re-board. The specs keep riding the next train, so a car's real red recurs there. The same signature twice in a row counts as the cars' red.

## 4. Culprit comment (#8075 row 6, the merge-train part)

On a red close, each car PR gets one comment. It names the first failed job, its first failing unit test (or the first failed spec), and the run link (`firstFailure`). A gate red names the gate's line instead. A `stale` close, including every non-car cause, posts no culprit comment.

## Re-measure

After a week of trains: cars per train, how often the screen refuses for retest breadth (`retest bound ~` lines in the screen logs), stale closes on `retest-broad`, and wall time from a train's first failed job to its close.
