# Actions API burn — audit, 2026-12-09

Kind: measurement · Re-measure-by: 2027-03-01

Read-only audit, asked by Bryce after the GitHub Actions installation token (`GITHUB_TOKEN`) hit
"API rate limit exceeded for installation" on 2026-12-09. Window measured: 00:00:09Z–02:52:29Z (785 runs, every run
of the repository in that window). Workflow sources read at deploy tip `b40305e2`. Raw run pages and the job logs
cited below are in `artifacts/logs/actions-burn/` (not committed).

## Re-measured 2026-12-21

Read with the Actions API and the `github token: core.used=… core.remaining=…` lines that Land's resolve and post jobs
log (#9633), from about 30 evenly spaced non-skipped Land runs per window (#14323).

| Window (Z) | Runs | Land runs (non-skipped) | Highest `core.used` seen in an hour |
|---|---:|---:|---:|
| 12-09 00:00–02:52 (the audit below) | 785 | 486 (303) | ran out twice |
| 12-19 00:00–02:52 | 522 | 328 (164) | 1,276 |
| 12-20 00:00–02:52 | 138 | 67 (46) | 941 |
| 12-21 00:00–02:52 | 486 | 301 (137) | 1,363 |
| 12-21 07:00–09:00 | 199 | 89 (60) | 851 |

- **The ceiling is now 5,000 an hour, not 1,000:** used plus remaining is 5,000 in every line read. The 2026-12-11
  outage (§Status of rows 2 and 6) already logged `core.used=5000`. The 1,000 below is what the docs said on 2026-12-09.
- **The spend is at most about 27% of that ceiling** in these windows. No sampled job hit the limit or the 300-call reserve.
  This is a sample: a peak between two reads can be higher. Two of the peaks are above 1,000, so the old ceiling would
  have run out again.
- Shipped since: row 1's `STALE_MAX: 2`, rows 2 and 6 (see §Status), and row 9 (Land's cron is `7,37`, the relay's is
  `29`). Rows 3, 4, 5, 7 and 8 were not checked. The per-workflow call counts and `land.yml` line numbers below are
  from 2026-12-09.

## The budget

`GITHUB_TOKEN` gets **1,000 REST requests per hour per repository**. `GET /rate_limit` does not count against it.
The secondary limits are 900 REST points a minute and 100 concurrent requests
(docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api, read 2026-12-09). Every workflow in this
repository shares that one bucket. Our own scripts use most of it, not CI, and Land runs most of those scripts.

## What broke, and when

The bucket ran out twice. Both times it was about 45 minutes into the hour.

| Window (Z) | Failed runs (all "rate limit exceeded for installation" or HTTP 403) |
|---|---|
| 00:46–00:57 | Land stale sweep 48198985755; Land workflow_run ×7 (e.g. 48199422789, resolve log: `gh: API rate limit exceeded for installation` at 00:50:17); Land pull_request_target ×3; Land schedule 48200340007; PR CI relay schedule 48200348243 |
| 02:45–02:51 | Pages deploy 48215560379 (`deploy-pages`: "Creating Pages deployment failed … API rate limit exceeded", status 403; the retry ran 1 s later and failed the same way); Land stale sweep 48215916627 (`merge train screen`: `= merge-train error — HTTP 403`); PR CI relay 48215961073; Land schedule 48216158471; Land pull_request_target ×3 on claude/shot-argv-9578 |

**The first outage (00:46Z) was not reported.** It was the same failure, two hours before the one in the brief.

Before each outage, these non-skipped runs used the 1,000-request budget:

| Workflow · event | 00:00–00:46 | 01:00–02:00 (no outage) | 02:00–02:45 |
|---|---:|---:|---:|
| Land · pull_request_target | 44 | 29 | 34 |
| Land · workflow_run | 30 | 26 | 18 |
| Land retry · workflow_dispatch | 23 | 15 | 15 |
| Land stale sweep · workflow_dispatch | 6 | 5 | 3 |
| Land · push / schedule | 3 | 3 | 3 |
| CI · pull_request | 29 | 25 | 12 |
| Cancel CI of a closed PR | 16 | 12 | 7 |
| everything else | 16 | 14 | 17 |
| **total (Land)** | **167 (106)** | **129 (78)** | **109 (73)** |

GitHub's rate-limit window is a rolling hour, not a clock hour. Still, the data fits a ceiling of about 1,000 calls
per ~110–170 non-skipped runs, or **about 6–9 REST calls per non-skipped run on average**. Most of them come from
Land jobs. CI itself makes almost no REST calls: one `gh api` at `.github/workflows/ci.yml:1035`, plus artifact
actions.

## Runs per workflow, whole window (00:00–02:52Z)

| Runs | Workflow | Event | Conclusions |
|---:|---|---|---|
| 314 | Land | pull_request_target | skipped 180, success 119, cancelled 9, failure 6 |
| 86 | Land | workflow_run | success 74, failure 7, skipped 3, cancelled 2 |
| 79 | PR CI relay | workflow_run | skipped 73, success 6 |
| 77 | CI | pull_request | success 68, failure 5, cancelled 1 |
| 58 | Land retry (`pr=… head=… attempt=…`) | workflow_dispatch | success 58 |
| 48 | Red train watch | pull_request | skipped 41, success 6 |
| 41 | Cancel CI of a closed PR | pull_request_target (40) / schedule (1) | success |
| 16 | Land stale sweep | workflow_dispatch | success 12, failure 2, cancelled 2 |
| 14 | Spec timings | workflow_run | success 10, skipped 4 |
| 8 / 7 / 6 | Tip alarm / Revert-first / Pages re-arm (prose) | workflow_run / workflow_run / push | — |
| 6 / 6 / 6 | Land schedule / Land push / Pages deploy push | — | Land schedule failed 2 |
| 6 | PR CI relay | schedule | failure 2 |

That is **486 Land runs in 2 h 52 m (≈170 an hour)**: 62% of all runs. 303 of them ran at least one job. When this
was measured, 16 PRs were open against the deploy branch: 13 with `land`, 1 a train and 2 drafts.

## Triggers, concurrency and calls: one row per workflow

A "call" is a REST request made with the token. **N** is the number of open `land` PRs (13 now), **C** the number of
cars on a train, **R** the number of in-progress Land runs.

| Workflow | Triggers | Concurrency | REST calls per run (from the code) |
|---|---|---|---|
| `land.yml` (Land) | pull_request_target `labeled, unlabeled, ready_for_review, converted_to_draft, synchronize, reopened, edited` (`:156-162`); push to the deploy branch; schedule `17,47 * * * *`; workflow_run on **every** completed `CI` and `Deploy to GitHub Pages`; workflow_dispatch (retry `pr/head/attempt`, or `stale=true`) | `land-<pr>` (cancels only for pull_request_target), `land-train-run`, `land-stale-sweep`, `land-red-train`, `land-tip`; noise labels and body edits each get their own `land-noise-<run>` / `land-edit-<run>` group (`:238-249`) | resolve: `merge_paused` 2+ (`:341,:345`), open pulls 1 (`:403`), 1 per PR (`:424`), statuses 1–2 per PR (`:500,:521`). land-gate: `merge-gate.mjs` ≈ 10–12 per PR (`tools/ci/merge-gate.mjs:1389-1460`: pull, events (paged), comments (paged), issue, check-runs, CI runs, retry, deferral, deploy tip, branch). post ≈ 5–8 per PR (`:970-1321`). arm ≈ 8 (`:1386-1646`, with its own `merge_paused`). retry: 1 runs list, 1 GraphQL, 1 dispatch (`:1697,:1721,:1755`). sweep: `merge_paused` 2, then 1 list each for `land` PRs / history / tip, then **2 per land PR** (`:1882,:1886`), then ≤4 dispatches (`:1927`); a push-driven sweep also does **1 + one per recent Land run** (`:1801-1805`). kick_defer: **4 status lists + one per queued run** (`:1989-1995`). train-screen: **settle poll, up to 24 × R** (`:2161-2168`), memo reads 3+ (`:2209-2219`), `merge-train.mjs --screen` (60 request sites; per car). train: `merge_paused` 2 (`:2310`) + `merge-train.mjs --build`. |
| `ci.yml` (CI) | pull_request `opened, synchronize, reopened, ready_for_review`; schedule 16:17; workflow_call; workflow_dispatch | `ci-pr-<n>`, cancel-in-progress on PR events | ≈ 1 (`:1035`), plus artifact actions |
| `pages.yml` (Deploy) | push to the deploy branch (except docs); schedule 10:53; dispatch | `pages-train-<ref>`, no cancel | a few, plus `deploy-pages` (the step that 403'd) |
| `pr-ci-relay.yml` | workflow_run on every `CI`; schedule `:14` and `:44` | job `pr-ci-relay`, no cancel | workflow_run: skipped unless a PR's CI failed or was cancelled, else ≈ 5–8. schedule sweep: 1 open-pulls page + **1 per open PR head** (`tools/ci/pr-ci-relay.mjs:124-129`) ≈ 17 |
| `ci-cancel-on-close.yml` | pull_request_target `closed`; schedule `22 */4` | none | ≈ 2 plus 1 per run cancelled (`:37-56`) |
| `spec-timings.yml` | workflow_run on Pages and CI (deploy and `train/**`) | `spec-timings` | a few (artifact reads) |
| `tip-alarm.yml` | workflow_run on CI, Pages, Tip sweep (deploy branch) | `tip-alarm` | a few |
| `revert-red.yml` | workflow_run on Pages (deploy branch), only on a red | `revert-red` | `revert-red.mjs`, 13 request sites; skipped on green |
| `pages-red-tip.yml` | push to the deploy branch (docs paths) | `pages-red-tip` | `pages-rearm.mjs --dispatch` |
| `train-red-watch.yml` | pull_request (train heads only) | per PR, cancels | `leg-early-exit.mjs` (train only; skipped otherwise) |
| `tip-sweep.yml`, `flake-tally.yml`, nightly and weekly crons | schedule (odd hours :33; `8 */2`; daily or weekly) | own groups | not significant in this window |

## Duplicates and fan-out

1. **A push to a `land` PR starts several Land runs on the same head within a minute.** 77 of the 119
   non-skipped pull_request_target runs started within 60 s of another run on the same head. Example:
   claude/arm-confirm-9576-m1 `cf4a37de` had 5 runs between 02:13:30 and 02:13:48. A ship or hand-off sends a
   `ready_for_review`, a `labeled land` and one `edited` per body PATCH. `cancel-in-progress` replaces only a run in
   the same `land-<n>` group, and an `edited` run sits alone in its own `land-edit-<run id>` group.
2. **The two runs on claude/shot-argv-9578 at 02:46:22 and 02:46:25 (48215735251, 48215742078) were both `edited`
   events.** These were two body PATCHes 3 s apart. Each resolve logged "body edit leaves the Plan checklist and
   train manifest unchanged; nothing to re-gate". That path exits before any REST call (`land.yml:324-331`), so the
   cost is 2 runners and 0 calls. **Body-edit runs inflate the run count, not the API spend.** Labels other than
   land, hold, config-ok, ratchet-raise, deploy:red and priority are worse only in count: 180 skipped runs.
3. **Re-gate dispatches go out in bursts of 4, and ~46 of the 58 came that way.** There were 12 one-minute bursts of
   3–4 dispatches (00:06, 00:20, 00:35, 00:39, 00:42, 00:46, 01:14, 01:21, 01:49, 02:05, 02:24, 02:31).
   `STALE_MAX: 4` is the cap per sweep (`land.yml:218`, dispatch at `:1927`). **22 PRs hit attempt 2 or 3:** 18
   reached attempt 3 and #9572 was retried 6 times across two heads. Every retry runs the full chain again
   (resolve → land-gate → post, and arm on a pass), about 20–30 calls. With a train in flight, most of these
   re-gates can only answer "waiting — boards the next train".
4. **The same dispatch was sent twice.** `pr=9584 … attempt=2` was dispatched twice at 01:21:57Z and
   `pr=9572 head=2a0c2df4 attempt=1` twice at 01:21:59Z. Two overlapping Land runs (a sweep and a retry job)
   dispatched the same re-gate, and nothing dedupes by `pr/head/attempt`.
5. **Land's workflow_run fires on every CI completion, for any PR.** That was 86 runs, about 30 an hour: PR CI, train
   CI, and Pages. On PR CI, resolve reads `commits/<sha>/pulls`, `merge_paused` and the open pulls before it can
   tell the PR has no `land` (`:341-403`). After a Pages success on the tip, resolve scans the whole land queue
   (N × merge-gate).
6. **One tip push starts a chain of up to 7 workflows.** Pages → Land (workflow_run) + Tip alarm + Revert-first +
   Spec timings. The push itself also starts Land (push: sweep + train) and Pages re-arm (prose). Land then
   dispatches a stale sweep (`:2033`, `:1706`).
7. **The schedules overlap at :14–:17 and :44–:47, which is when both outages hit.** Land (`17,47`) and the PR CI
   relay sweep (`14,44`) both run in those minutes, and cron runs late: Land's schedule ran at 00:55 and 02:49.
   Both outages began at :45–:46, when that cluster came on top of a full hour of PR traffic.
8. **`merge_paused` is read up to 4 times in one Land run,** in resolve, arm, sweep and train (`:339`, `:1384`,
   `:1825`, `:2308`). Each read is an issues list plus a paginated events read, so 2 or more calls each.
9. **Polling and N+1 reads.** These appear in kick_defer (4 status lists, then a jobs read per run), in the train
   settle loop (a jobs read per in-progress run every 20 s, up to 24 polls), and in the push-sweep rate check (a jobs
   read per Land run created in the last 20 min). The rate check alone can spend about 30–50 calls just to decide
   whether to sweep.
10. **No shell `gh api` in the workflows reads the rate-limit headers or backs off.** The Node client
    `tools/ci/github-api.mjs:52,:103` does read `x-ratelimit-remaining` and waits for the reset. In the workflows,
    only the sweep notices an exhausted quota (`quota_exhausted`, `:1872`). `deploy-pages` retried 1 s after a
    rate-limit 403.

## Ranked fixes (by estimated calls saved per hour, out of 1,000)

The savings are estimates from the code paths above, scaled by the run counts in this window. Every row edits
`.github/workflows/` (PROTECTED: needs Bryce's `config-ok`) except where it says `tools/ci`.

| # | Fix | Where | Est. saved / h | Risk |
|---:|---|---|---:|---|
| 1 | **Don't re-gate a PR that can't board yet.** When a train is open, the sweep and retry dispatch only trains and `deploy:red`/`priority` fixers (the retry job's GraphQL filter already does this at `:1721-1735`; the sweep doesn't). Lower `STALE_MAX` from 4 to 2. | `land.yml:218`, `:1878-1927` | 250–400 | Medium: a stale green gate waits for the train pass or the next sweep (≤30 min) |
| 2 | **Read the rate limit first, and save the last 150 calls for what must not fail.** A free `gh api rate_limit` at the top of resolve, sweep, train-screen and the relay; below 150 remaining, skip optional work (sweep, screen, relay sweep, spec-timings). Pages deploy and arm keep the reserve. | `land.yml` resolve / `:1772` / `:2039`; `pr-ci-relay.yml`; `spec-timings.yml` | protects deploy; 0–200 | Low: optional work only waits for the reset |
| 3 | **Back off on a rate-limit 403 before the Pages retry.** Wait until `x-ratelimit-reset` (≤10 min) instead of retrying at once, or hand off to the re-arm. | `pages.yml:445` (retry step) | 0 calls; turns the 02:50 red deploy into a late green | Low |
| 4 | **Read `merge_paused` once per run.** Compute it in the first job and pass it as an output; arm keeps one re-read only right before the merge call. | `land.yml:339-345`, `:1825-1831`, `:2308-2314` | 80–150 | Low–medium: a pause made mid-run still caught by arm's re-read |
| 5 | **Remove the N+1 and polling reads.** Replace kick_defer's 4 status lists with one `runs?branch=…&per_page=100` filtered in jq. In the settle loop, raise the poll to 45 s and stop after 8 tries. In the push-sweep rate check, read jobs only for runs titled sweep or train, or keep a marker artifact instead. | `land.yml:1989-1995`, `:2161-2168`, `:1801-1805` | 60–150 | Low |
| 6 | **Filter workflow_run earlier.** Skip PR-CI `workflow_run` events whose PR doesn't carry `land` before the 4–6 setup reads (one `pulls/<n>` read, or check the run's `pull_requests[]` against the open-pulls list resolve already fetches). Drop train-CI completions where a train-red row already handles them. | `land.yml:255-266` resolve `if:`, `:377-403` | 50–120 | Medium: a PR that gets `land` while CI runs is re-gated by the label event, as today |
| 7 | **Dedupe re-gate dispatches by `pr/head/attempt`.** Before dispatching, look for a queued Land run with the same title (the sweep already has `sweep_pending`), or put retry dispatches in a group keyed `land-<pr>-<head>-<attempt>`. | `land.yml:1755`, `:1927` | 10–40 | Low |
| 8 | **One body PATCH per ship.** Merge ship-pr's hand-off writes so one ship sends one `edited` (it costs runners, not calls). | `tools/ci/ship-pr.mjs`, `tools/ci/gh-body.mjs` (not PROTECTED) | ≈0 calls; −30–60 runs/h | Low |
| 9 | **Spread the crons.** Move the PR CI relay sweep from `14,44` to `:29` only (workflow_run already covers fresh reds) and Land's cron to `7,37`, so the two don't stack at :45. | `pr-ci-relay.yml:10-11`, `land.yml:174` | 15–20, plus no burst at :45 | Low |

Fixes 1, 2 and 4 together take roughly 40–60% off the measured ~1,000/h, which keeps Pages deploys clear of the
limit. The numbers are only good to about a factor of 2, because no run logs its own call count. To measure the
real spend, have each Land job log `gh api rate_limit --jq .resources.core.used` (free) at its start and end, and
re-measure by the date above.

## Status of rows 2 and 6 (2026-12-11, #10852)

The token ran out again on 2026-12-11 from about 05:27Z to 06:00Z (`core.used=5000 remaining=0`, HTTP 403 in Land
`resolve`), so every Land run and stale sweep 48721319244 failed. Bryce picked this fix at 05:47Z. Row 1
(`STALE_MAX: 2`) was already on the tip.

- **Row 6, done.** Resolve's pick step now exits after the one `pulls/<n>` read per PR when a PR-CI `workflow_run`
  has no PR that asks: no `land` label, not armed, not a `train/` head. That run skips the gate-status read, the
  pause and open-pulls reads, and the post job. A PR that asks keeps the old path. Pinned by
  `tests/unit/land-workflow-run-filter.test.mjs`.
- **Row 2, done with a 300-call reserve** (`RATE_RESERVE` in `land.yml`'s `env`, not 150). Below it, a free
  `rate_limit` read on `GITHUB_TOKEN` skips retry's per-PR re-gate dispatches, the stale sweep (checked in its `rate`
  step, before the push-driven history reads, and again in the re-gate step for the cron), and the train screen's settle poll (it screens at once). Each skip logs
  one `::notice::rate reserve: …`. Arm, the train build and its kick, and Pages keep the reserve. An unreadable
  `rate_limit` runs as before. `pr-ci-relay.yml`'s sweep keeps its 150 reserve from #9633. Pinned by
  `tests/unit/land-rate-reserve.test.mjs`.
