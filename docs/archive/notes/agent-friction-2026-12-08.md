# Agent friction retro — 2026-12-08

Kind: measurement · Was due: 2026-12-22

Archived 2026-12-21 (#14323), not re-measured: a finished one-day retro. The figures keep their original date.

Refs #8584. Where the 2026-12-08 worker sessions lost time, ranked by minutes summed across sessions. This note only
reports; it implements nothing. Rows already tracked in #8584 / #9173 (B1-B9, D1-D3, E1-E5, R1/R2, P1-P3, F1/F2/F6)
are not repeated: `subscription.created` idle wakes showed up in every session again and are E5.

## Method

- Sample: the 17 sessions the orchestrator named (14 PR/issue workers, one late PR worker, the groomer, the PR
  sentinel), all created 2026-12-08, plus three launches it reported as "already done" (checked with `get_session`).
- Read with `list_events {kinds: [user, assistant, result], limit: 100}`, every page of each worker (2-8 pages); the
  sentinel only for 10:20Z-15:43Z (12-page cap; 2026-12-07 17:43Z to 12-08 10:20Z is UNREAD). Pages were digested
  with `tools/ci/session-transcript.mjs --width 220`.
- Eight parallel readers (general-purpose subagents, not agent `session-reader`: its 30-turn cap is too small for an
  8-page session), 2-4 sessions each, one fixed row schema. The parent then re-found every finding in the top 12
  in the saved pages by event text and time before ranking.
- Minutes lost = the gap between a call and its result, or between a wrong step and the step that corrected it.
  A floor run counts whole when a narrower selection existed or the run had to be repeated. Rows marked INFERRED were
  not timed directly. Costs are `get_session` totals.
- Event ids are the first 8 characters of the event uuid, with the UTC time; sessions are named by PR or issue
  (table below). Nothing was sent to, or changed in, any sampled session.

## Sample

All ids start `session_017Yzwx`. Split = productive / waiting on floor or CI / friction, in minutes.

| Session | Task | Wall min | Cost | Split |
|---|---|---|---|---|
| `vuUq39bxXn5fyzCbu` | ISSUE 9330 → #9385 | 64.5 | $8.80 | 20 / 28.5 / 16 |
| `zScuYedQyKyRPugKM` | ISSUE 9382 → #9388 | 60.5 | $3.29 | 9 / 33 / 18.5 |
| `wu6nPDKDReZPcZWDn` | ISSUE 9383 → #9386 | 38 | $3.20 | 8 / 29 / 1 |
| `vk2K6g3xvoDwSVCxM` | ISSUE 9277 m2 → #9384 | 96 | $10.38 | 31 / 57 / 8 |
| `vGZKSo5yWDfWHAuxs` | PR 9339 | 48.6 | $2.03 | 8 / 21 / 20 |
| `zSGLGStbZ5SA4grJQ` | PR 9333 | 5.2 | $1.45 | 2.5 / 1 / 1.7 |
| `xhJA9gFqSD3LnCAyd` | PR 9296 | 23 | $1.77 | 9 / 11 / 3 |
| `x8mpJzmV6CRTHwJsP` | PR 9358 | 40 | $2.67 | 9 / 20 / 11 |
| `veMVSUoBp9AWtzmbf` | PR 9336 | 34 | $2.76 | 9 / 25 / 3 |
| `yWjSUdE7aS5vMPVzX` | PR 9343 | 18 | $2.52 | 4.5 / 12 / 3.5 |
| `wA7eBFAtUJXtp253b` | PR 9350 | 33 | $1.98 | 6 / 7 / 20 |
| `wcacMdY2zgL5yX5N3` | PR 9321 | 40 | $2.03 | 7 / 33 / 3 |
| `zsPSC1PZU7UK79jnK` | PR 9335 | 19.3 | $1.60 | 3.4 / 15.6 / 0.3 |
| `wzdBB5zL6mkthCca5` | issue 9393 → #9394 | 18.6 | $2.30 | 4.6 / 12.5 / 1.6 |
| `vMv2jLfkagFge8ooB` | PR 8972 | 11 | $1.60 | 4 / 5 / 2 |
| `zFtFLFurDPDx44EYZ` | groomer pass 2 | 6 | $3.05 | 4.5 / 0 / 1.2 |
| `zTRY4SRSwmoirymUb` | PR sentinel (10:20Z-15:43Z) | 323 | $13.6 in range | 7 / 311 / 5 |

The 16 workers: 556 wall minutes, $51.43; 139 productive, 311 waiting, 113 friction (the split is each reader's
estimate and sums to within 2%). Waiting is 56% of wall time, and the largest findings below are about what makes
that wait long, not about agents thrashing.

## Ranked findings

| # | Finding | Min lost | Sessions | Kind |
|---|---|---|---|---|
| 1 | The local floor widens to the whole suite (1190-1480 files, 16-22 min) | ~145 | 9 | tool, rule order |
| 2 | Two batch members both edit hand-sorted `STAMPED_LAZY` in `sw.js` | ~34 | 1 | brief, generator |
| 3 | `needs-sync` takes ~2 min, is run in the foreground, exits 1 for "no" | ~20 | 9 | tool |
| 4 | A sync voids `config-ok` on a PR Bryce already tapped; the brief says it will not | 3 PRs parked on Bryce | 3 | brief |
| 5 | Pre-commit and ratchet refusals that name the rule, not the fix | ~11 | 3 | tool message |
| 6 | Brief gaps: OWNED wrong, sync flag missing, stale issue launched | ~8 + $4.13 | 7 | brief |
| 7 | PR sentinel: watch list lives only in context; WATCH/UNWATCH relays | ~5.5, ~$4.4 | 1 | brief, hook |
| 8 | "Add `land` once ready-gate exits 0" cannot happen on an already-ready PR | ~5 + 1 false report | 8 | brief, tool |
| 9 | Owner prefix guessed (`claude:` / `claude-cloud:`, not `cloud:`) | ~3.5, 16 calls | 4 of 4 | skill |
| 10 | `bash-guard` calls a bounded `gh api` read loop a poll loop; `pr-board --json` shape guessed | ~3.5 | 5 | hook, tool |
| 11 | `wait-for` over the foreground cap, and waiters stacked on a task that already notifies | ~3 | 7 | tool, skill |
| 12 | Foreground `git fetch` on the shallow clone | ~2.2 | 2 | brief |
| 13 | Stop hook asks for a push while the floor runs, counting merged tip commits | ~2 | 6 | hook |
| 14 | `gh-body` prints "update unverified" on a body that saved correctly | ~0.5 | 3 | tool |

### 1. The local floor widens to the whole suite (~145 min, 9 sessions)

`tooling-fast --changed` ran 1190-1480 unit files for 16-22 minutes in three situations.

**1a. The floor ran on an uncommitted sync merge (~43 min, 3 sessions).** `syncMergeScope`
(`tools/ci/tooling-fast-select.mjs:279`, called at `tools/ci/tooling-fast.mjs:854`) narrows the floor to the files
the merge decided, but only when the merge is committed. AGENTS.md loop step 3 puts the floor before `git commit`;
`.claude/skills/check-changes/references/sync-pr.md:37` puts the commit first. Sessions following the loop got the
merged tip's whole diff as "changed". The same sync, committed first, ran 55-110 files in about 5 minutes (PR 9343).

- PR 9350: `21f3998f` 12:59:10, `fdd4bcda` 13:08:18 (`changed=483 files=1480 because=index.html`), ~19 min.
- PR 9358: `3a7ee9ba`, `25970f74` 12:24:56 (`changed=365 files=1475 because=index.html`), ~10.5 min.
- PR 9336: `e57904a5` 12:25:33, `6af7824d` 12:44:30 (`changed=212 files=1472 because=sw.js`), ~14 min.

Fix: in `tooling-fast.mjs`, when `MERGE_HEAD` exists, either scope from the in-progress merge the same way or refuse
with "commit the merge first (sync-pr.md)". One sentence in AGENTS.md loop step 3 for the sync case.

**1b. One config or shell file forces the full suite (~88 min, 5 sessions).** `tooling-fast-select.mjs:422`
(`index.html`), `:424` (`sw.js`) and `:757` (`<path> forces full suite`).

- 9383, `ci.yml`: `c80c7144` 11:05:43 to `ce1437f5` 11:23:24, 1192 files, ~17 min.
- 9382, `ci-cancel-on-close.yml`: `449cee38`, `01326a01` 11:05:21, 1190 files, 18.3 min.
- 9277, `sw.js`: `6ea61995` 11:45:20, 1344 files, ~19 min (its second full floor is counted in finding 2).
- PR 9321, a `manifest.cjs` conflict: `4f9a708f` 13:34:41, 1231 files, ~18 min.
- PR 9339, re-verify after a sync because the deploy tip was not the last verified head: `31fbac54`, `5147d6d4`
  11:51, 1211 files, ~16 min.

Some of this is the floor doing its job. What is avoidable is not known without a rule-by-rule check: a workflow
file with no unit test importing it (9382, 9383) is the clearest candidate for a narrow row. Fix: add narrow rows
for `.github/workflows/*.yml` (the workflow tests plus guards) and for an `sw.js` list-only edit.

**1c. The full floor reports a cheap guard failure only at the end (~13.5 min counted, 4 sessions).** 9330 waited
13.5 min for a ratchet line count (`6189e822` 10:58:34; `tracks.js` 568 > 567, `eagerCodeBytes`) and ran the floor
again. 9382 waited 18.3 min for `tmpdir-ratchet`, which takes 324 ms (`c636e8c4` 11:23:51). PR 9358 hit
`deploy-branch-literal` the same way (`b14d5fcc` 12:44:15), PR 9336 `lease.test`. Fix: `tooling-fast.mjs` runs the
guards subset (48 files) first and stops on a red before starting the other ~1150.

### 2. Two batch members edit hand-sorted `STAMPED_LAZY` (~34 min, 1 session)

9277 m2 conflicted with m1 (#9376) in `sw.js`: `7b0ded25` 12:03:21, `8880229e` 12:03:47, `a7d84616` 12:37:54. Cost:
one sync, a second full floor (`36c062ae` 12:25:08, ~19 min) and a second CI round. `gen-shell` writes
`REQUIRED_LAZY` but not `STAMPED_LAZY`, so each member edits the list by hand. Fix: generate `STAMPED_LAZY` too; until
then a batch brief says "m2 pushes after m1 lands" when both members add a lazy bundle.

### 3. `needs-sync` in the foreground (~20 min, 9 sessions)

Each call takes 90-130 s and several ran past the 120 s Bash default. Exit 1 means "no sync needed"
(`tools/ci/needs-sync.mjs:714`), which reads as a failure in a chained command.

- PR 9339 `22bd1fbf` 11:26:17, `2ae832fa` to `a2f5dc3e` 12:11-12:13 (~4.5 min); PR 9296 `25d31516`, `42f5a686`
  (3.5); PR 9336 `9bcfb755` 12:52:59 (2); PR 9321 `837cb8b3` 13:59:28 (2); 9277 `2d0a7d06` 12:01:01 (2); PR 9333
  `0f0a2e73` 11:51:06 (1.5); 9330 `ed662944` 11:34:28 (1.5); PR 8972 `eaf2665d` 15:05:30 (1.5, chained with a
  fetch); 9393 `47a30794` 14:09:08 (1.5, INFERRED).

Fix: `needs-sync` reads cached remote refs as `sync-pr --plan` already does (`source: cached-remote-refs`) and
fetches only with `--fetch`; print the verdict line before any slow step; steward §Red 1 says to background it.

### 4. A sync voids `config-ok` that Bryce already gave (3 PRs parked)

Three CONTINUE briefs said the `config-ok` step was "routine: the orchestrator adds it" or "stays inside that tap".
The sync changed the PR's own config-path diff, and the gate then needed a fresh click from Bryce.

- PR 9336: brief `0288d538` 12:23:38; `57164ca9` 12:46:52; `d45f18fb` 12:55:01; gate `320a81ae` 12:56:49 ("needs a
  fresh config-ok: a push changing the PR's own config path diff").
- PR 9358: `a6d8249e` 12:49:55, `8d5a9f74` 12:51:19. PR 9350: `5645020a`, `7f62a8f5` 13:25:49.

Agent minutes were small (about 2 each, INFERRED); the cost is three PRs that finished and then waited on a human
step nobody had predicted. Fix: the CONTINUE brief's HUMAN STEPS line is computed: PROTECTED config path in the diff
and a sync needed means "Bryce re-taps `config-ok` after the sync". Open question for #8584: whether a sync merge
that leaves the PR's own config diff byte-identical should keep the tap.

### 5. Pre-commit and ratchet refusals (~11 min, 3 sessions)

- 9277: two blocked commits, `84d1cf50` 11:10:08 and `baa804be` 11:23:22 (~4.5 min): the message did not say which
  list to edit.
- PR 9343: pin ratchet `BOOK-OWN` after a tip merge, `5cb25faf` 12:53:22, `c5e7b7f0` 12:54:08 (~4.5 min): the message
  does not name the session's own unbooked pin.
- 9330: ceilings not lowered after a shrink, `d4243c0f` 11:16:30 (~2 min).

Each commit also pays 77-95 s for the guards hook. Fix: the refusals print the edit to make (file, key, value).

### 6. Brief gaps (~8 min and $4.13, 7 sessions)

- Three launches were already done on the tip and ended in 1.3-2.4 min with no PR: `xVJLPTpeGK84RjUSS` (#6545 m1,
  $0.97), `wg8fu6f9XUW15cB4u` and `zX4p6udY1jJUGwAt9` (#2394 rows, $1.62 and $1.54). The briefs were built from the
  issue body without checking merged PRs. Reported by the orchestrator; ids, times and costs confirmed by
  `get_session`.
- OWNED named a file that does not exist (9383, `f3faf365` 11:03:40) and left out the VM-loader tests a change
  needed, costing one `needs-decision` round trip (9277, `8396d7c9`, `ccb9ebd6` 11:17:17, ~3 min).
- "Merge the tip in" on a clean-behind PR without naming `--force-clean-behind`: PR 8972 (`f54b0f25` 15:07:12,
  `15adba01`, `2309c591`), PR 9339 (`ae6f0f6d`), PR 9296.
- Domain skills loaded on top of steward led to a compaction 10-16 minutes in (9330 `64eb535e` 10:42:26; 9277
  `d53d9cc2` 11:18:28). Workers start at 140-155k of a 300k window.
- PR 9333's CONTINUE needed one local `merge-gate --pr` call, not a session (`8bc7e343`).

Fix: `ready-sweep.mjs` checks each unit's Done-when paths against merged PRs since the issue's last edit before it
lists it; `brief.mjs render` verifies OWNED paths exist and prints the exact sync line for the PR's verdict.

### 7. PR sentinel overhead (~5.5 min, ~$4.4 of $13.6 in range)

- The watch list lives only in context. Three compactions in 5.4 h (`e7ec4a08` 10:22:58, `21a56005` 11:31:59,
  `439fdf8c` 13:09:59; ~$2.1). After the first it re-subscribed a PR it already watched (`3f33a1cb` 10:20:29 then
  `9e0dd6a5` 10:40:53) and later unsubscribed PRs it was not watching (`4a7b4d25` 11:31:27, `da36b0e4` 12:57:34,
  `4234f4f5` 14:01:45).
- 17 orchestrator WATCH/UNWATCH relays, each two turns (about $0.30 a pair, ~3 min): #9343 `da36b0e4` 12:57:34 then
  `4294ce61` 13:08:21; #9350 `766802d9` 13:10:03 then `561b740e` 13:31:01.
- The re-armed check-in prompt carries a 45-PR list inline that is stale by the next fire (`36e7c93c` 10:40:57,
  `57dfbd91` 12:18:22).
- Hand-written `check-runs` + `jq` where `ci-watch.mjs --pr <n> --once` exists (`13b555b1` 12:19:43, `62f6b4ad`
  12:49:59).

Its 9 merge and close reports were all correct. Fix: the sentinel writes its watch list to one durable place and
the compact-resume hook restores it; the check-in prompt says "read the list" with no numbers; workers send
`UNOWNED` to the sentinel directly.

### 8. "Once ready-gate exits 0" on an already-ready PR (~5 min, 8 sessions, one false report)

`ready-gate.mjs:157,175` returns `not-draft` and exits 1 for a PR that is already ready. Every CONTINUE on a ready PR
hit it: `7f885528` 12:54:52, `70710351` 13:08:01, `a5f8854f` 13:30:33, `73f2c47f` 11:55:27, `0bc5c0a7` 13:40:52,
`07161eb4` 14:01:32, `b4c9a521` 12:26:18, `11722b7c` 13:03:00. Two sessions hid the exit code behind `| tail`, and
PR 9358 told the orchestrator "ready-gate ok" (`a4ab435f` 13:02:55, `4b2e7751` 13:03:15). Fix: the brief names
`ship-pr.mjs --pr <n> --apply --unsubscribed` as the trigger (it handles a ready PR); `ready-gate` exits 0 with
`next: add land only` when every other row passes.

### 9. Owner prefix guessed (~3.5 min, 16 calls, 4 of 4 issue workers)

`.claude/skills/steward/SKILL.md:27` says `<host>:<session id>` and never names the host. All four issue workers
wrote `claude:` or `claude-cloud:`; `open-pr.mjs:156` then defaulted to `cloud:` (`write-guard.mjs:80`) and refused
the session's own claim as a rival, and `ship-pr` refused on owner mismatch.

- 9330: `da8cc8b4` 10:32:48, `ebfa8198`, `88d06395` 11:18:49, `1bd02909` 11:36:18. 9382: `d2049337`, `dadaf03b`
  12:02:14. 9383: `b550252a` 11:25:06, `3e4c19b9` 11:39:51. 9277: `4c96ec22` 11:16:09 (went around `open-pr` with
  raw REST), `7b0ded25` 12:03:21.

Fix: steward §Lane 1 says "`open-pr.mjs --issue <n>` claims for you; never hand-claim", and `write-guard.mjs:62`
`sameOwner` already knows the four spellings, so `open-pr` can use it for the claim check.

### 10. `bash-guard` poll-loop false positive; `pr-board --json` shape (~3.5 min, 5 sessions)

A bounded `for n in …; do gh api …; done` read is refused with "poll loop — subscribe_github_ci" (`bash-guard.py:812`;
no tool has that name): 9383 `91296eae` 11:03:44, 9277 `99234fc7` 11:02:56, groomer `b1195d35` 15:31:17, sentinel
`0ee6f9c1` 11:25:25. The message is #9190 F10a; the new part is why agents write the loop: no tool answers "which
open PRs touch path X", and `pr-board --json` (80-100 s) is parsed with a guessed key (`d.prs || d`; the key is
`rows`): 9277 `d77a8a10` 11:04:46, `0b3a94d7`; PR 9333 `1677cd97` 11:53:27. Fix: `pr-board.mjs --touches <path>`.

### 11. `wait-for` misuse (~3 min, 7 sessions)

`--timeout` is minutes with a 590 s foreground cap (`tools/ci/wait-for.mjs:8`). Four refusals: `24db1364` 12:58:36,
`8f357c4f` 11:28:49, `727cba40` 13:22:41, `ab983002` 13:22:34. Five sessions stacked a `wait-for`, Monitor or
TaskOutput on a background task that already notifies on exit (9383 `b7609afa`, `31cf3f5c`, `9460fbc7`; PR 9333
`d9a93cfc`; PR 9296 `13284295`, `55ed2c8d`; PR 9350 `7e277292`; PR 8972 `5beb15a2` then TaskStop `74d93f0d`).
Fix: the usage error prints the corrected command with `--background`; one line in `check-changes` waits.

### 12-14. Smaller rows

- **12.** Foreground `git fetch` on the shallow clone: PR 8972 `eaf2665d` (97 s, shared with finding 3), groomer
  `24f50d22` 15:29:38 (43 s). Which step was slow is INFERRED.
- **13.** The Stop hook asks for a commit or push while the floor runs, and counts the merged tip's commits as
  unpushed ("214 unpushed", PR 9335 `fd8bb997` 13:24:34; 9382 `63e26d35` 11:05:27; 9330 `f340df67` 10:45:02; 9277
  `a2d206bc`; 9393 13:54:43). PR 9296 committed mid-floor (`d3e312ab` 12:08:53). Steward already says to answer in
  one line; the hook could stay quiet while a floor pid is alive and count only commits ahead of the merge base.
- **14.** `gh-body` "update unverified; saved body differs" on a correct save: PR 8972 `bf33b016` 15:07:39, groomer
  `5c9579f3` 15:32:20, PR 9343 `ac1a045e`. Each cost one re-read.
- Seen once or twice, under a minute each: `sed`/heredoc edits against steward's Edit rule (9383, 9277, PR 9339,
  PR 9336); `tests/groups.json` hand-edited (9330 `605473a5`, 9382 `803ce703`); `npm run gen` on unmerged files
  (PR 9321 `8fc533f1`); a mistyped session id (PR 9350 `6cbc22bb`); a guessed search query (groomer `6f16da05`).

## What went well

No sleep or shell-poll loops, no local browser runs, one `send_later` per push and cancelled at the end,
`unsubscribe_pr_activity` before `ship-pr`, `UNOWNED` sent every time. PR 8972 went from launch to `land` in 11
minutes on the repo tools alone; the groomer handled 26 issues in 5.5 minutes.

## Limits

- One day, one wave shape (mostly sync-and-land CONTINUEs); a feature-heavy day would rank differently.
- The productive / wait / friction split is a reader's judgment per turn, not a measurement.
- Finding 1b's avoidable share is unknown until each widening rule is checked against what its tests cover.
- The sentinel before 10:20Z and the orchestrator's own transcript were not read.
