# Quarantine hygiene 2026-12-03: the expiry clock, the timings feed and eight re-run-hidden reds

Kind: measurement · Re-measure-by: 2027-01-15 (re-scan `run_attempt>1` successes on ci.yml; the garage row expires 12-12)

Worker task `quarantine-hygiene` for the CI and process review (`docs/archive/notes/CI-PROCESS-REVIEW-2026-12-03.md`, PR
#8353): row 2 and three next-in-line rows. Tree: deploy tip `85f2ecbf`.

## 1. Quarantine expiry judged on the commit date

`tests/unit/flaky-quarantine.test.mjs` compared each row's `expires` with the wall clock, so at 00:00Z on the day
after a deadline every guards run on every head went red together (trains #8317 and #8318 on 12-03, runs
47009019985 and 47019392060). The test now reads the checked-out commit's committer date (`git log -1 --format=%cI`,
in UTC). One commit gives one verdict: a run that straddles midnight cannot drift red. The next commit after the
deadline still blocks, and every fresh push, sync and train fold is a new commit, so the deadline is still enforced.
The clock is the fallback only outside a git tree.

Early warning: `tools/ci/status-board.mjs` `quarantineExpiryWarning` prints one warning line (page and stderr) for each
row due within two days. The track-switch-memory row (expires 2026-12-05) is the #7464 worker's; this task did not
edit it.

## 2. The spec-timings feed

`spec-timings.yml` listened only to "Deploy to GitHub Pages". Since train-first (12-01) Pages reuses the train PR's
gate and runs no browser leg, so its runs upload no `spec-timings-junit-*`: the last sample was 2026-12-01 22:32Z. The
train's own CI run (a `pull_request` run on `train/<stamp>-…`, for example run 47068403017 with 17 junit artifacts)
now measures the folded tip. The workflow also listens to "CI", filtered at the trigger to `train/**` and admitted by
the job's `if:` only from a same-repository `train/` head. A dispatch takes the newest successful train CI run.

## 3. The eight re-run-hidden reds (review lens 3, rule 9)

| Run · job | Leg | Cause | Disposition |
|---|---|---|---|
| 46606377878 · 142501884330, 142501884289, 142501884550 | hud-layout 1of4, 4of4, selected-5 photo-studio-conditions | `cdn.playwright.dev … chrome-linux64.zip timed out after 30000ms` in the Chromium install | infra: `.github/actions/playwright-chromium` retries the install 3 times |
| 46606419911 · 142502637595 | selected-1 boot-guard | same download timeout | same |
| 46607503727 · 142504776463 | oversize terrain-over-road 2of3 | same download timeout | same |
| 46685403101 · 142778240143 | selected-1 (car-effects, parts-physics, garage-first-frame) | `garage-first-frame` vt-path case: blank presented capture | quarantined by exact title and signature, expires 2026-12-12 (#8215) |
| 46820236427 · 143252489152 | node `vm-b1` | `agent-hooks-vm` deferred car warm drain, 16 !== 0 at 05:51Z on 12-02 | already fixed: `e4322ceb` (#7977, 06:15Z) makes the test own the clock |
| 45787142997 · 139796677585, 45902482125 · 140191329891 | guards tooling C | `ci-ship-filter-geometry` C2a, `'false' !== 'true'` on 11-26 | issue #6977 (closed): the message now carries the step log. 0 of 12 local repeats failed; no recurrence found after 11-26. A new failure prints the log that names the cause |

No test was skipped and no tolerance changed.

## 4. The tools-runnable-cli race

`tests/unit/tools-runnable-cli.test.mjs` 'CLI clarity' compared `artifacts/dep-graph.json`'s mtime before and after
`scan-globals --help`. A peer that runs scan-globals for real rewrote it mid-assertion (local floor 2026-12-03 08:57Z,
mtime 1796287862417 → 1796288278661). The assertion now runs `--help` under Node's permission model with every write
denied (`--permission --allow-fs-read=*`): a write attempt throws `ERR_ACCESS_DENIED` in that process alone. A real
scan run under the same flags exits 1 with `ERR_ACCESS_DENIED`, so the check still bites.

## Re-measure (2026-12-18)

- **Expiry clock (§1):** `tests/data/flaky-quarantine.json` now holds 1 row, `perf-boost-press-pipelines-gl.spec.js`
  (since 2026-12-07, expires 2026-12-21). The garage row that expired 2026-12-12 is gone, so the deadline was enforced as
  designed. Re-measured.
- **`run_attempt>1` successes (the header's scan):** the newest 100 `ci.yml` runs (created since 2026-12-17; 662 exist) hold
  0 runs with `run_attempt>1`, so 0 re-run-hidden reds in that sample. The older window and the 12-03 count of eight
  were not re-scanned: the list API pages 100 runs at a time and this container did not walk the 12-11 to 12-17 range.
  Partly re-measured.
- **Spec-timings feed (§2), the eight reds (§3), the CLI race (§4):** not re-measured; they are fixes with no counter,
  and the old values stand as dated.

