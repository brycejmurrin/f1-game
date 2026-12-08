# Bash mining — the commands sessions repeat, 2026-12-08

Summary: 3,475 Bash calls from 40 agent sessions of 2026-12-08, folded into shapes and ranked. Three readers are built in this PR; twelve more rows are proposals or "the tool exists, sessions do not use it".

Kind: measurement + proposal · Re-measure-by: 2027-01-08

Bryce, 2026-12-08 18:44Z: "Let's have it also deeply analyze bash commands run by workers and orchestrator to
consider new scripts". Tip read: `fcafa568`. Sibling note: `docs/notes/orchestration-stall-2026-12-08.md` (PR #9444),
which measured where the time went; this note measures which commands were typed again and again.

## Summary

- The most repeated hand-written read is `gh api pulls/<n> --jq '<program>'`: 120 calls in 17 sessions, 81 of them
  the orchestrators', about 50 different jq programs for the same seven fields. Built: `tools/ci/pr-line.mjs`.
- The longest chain is run → jobs → job log → `sed` → `grep`: 91 calls in 9 sessions, a different `sed`
  and `grep` each time. Built: `tools/ci/job-log.mjs`.
- 23 of the 86 failed Bash calls are `bash-guard` refusing a read loop (`for n in …; do gh api …`) as a poll loop.
  `pr-line.mjs` takes several numbers in one call, which removes the commonest such loop. The guard itself is a
  PROTECTED path: row 3 is a proposal.
- Two rows are "the tool exists": `gh-comments.mjs --issue <n> --last 0` prints an issue body (48 hand reads), and
  `gh-post.mjs` posts a comment (the orchestrators posted 39 by raw `gh api`, 5 refused). Doc rows added.
- The orchestrator edits two scratch files by heredoc all day: `scratch/orch/OVERNIGHT.md` (67 calls) and
  `scratch/orch/sessions.json` (51 calls). Rows 6 and 7 propose one command for each.
- The tally itself is now a mode: `node tools/ci/session-transcript.mjs <page.txt>… --tally bash-shapes`.

## Method

1. Corpus: `list_sessions {mine:true}` newest 40, archived included, every role. For each, `list_events` with kinds
   `["assistant","user"]`, limit 100, paged back with `before_id`. 221 saved pages, 15,359 events, 40 CLI sessions.
2. A page is attributed by the CLI session id inside each event, not by the session asked for, and events are
   deduplicated by uuid, so a page that returned another session's events still counts once, in the right session.
3. Role: a CLI session with two or more `create_session` calls is an orchestrator. Two were (`8ddec785`, 425 Bash
   calls; `d6745514`, 252). The other 38 are workers, auditors and the sentinel.
4. Shape (`bashShape` in `tools/ci/session-transcript.mjs`): drop the `cd` / env / `export APEX_SUBAGENT=1`
   preamble and heredoc bodies; split on `;`, `&&`, `|`; each segment keeps its head. A `node` script keeps its path
   and sorted flag names. `gh api` keeps method and endpoint with numbers as `N`, shas as `SHA`, the repo prefix off.
5. Rank: calls × sessions, then failures. A call counts as failed on a non-zero exit, a hook or classifier refusal,
   or a re-run of the same shape within 3 calls after an error. Seconds are call-to-result, median.
6. Reproduce: `node tools/ci/session-transcript.mjs <pages> --tally bash-shapes --top 30 [--json]`.

Totals: 86 of 3,475 calls failed (2.5%). 52 were hook refusals (23 poll loop, 19 a subagent command without its
`export APEX_SUBAGENT=1` first line, 10 a `gh api` write whose body the guard could not read), 10 classifier
denials, 13 plain non-zero exits, 4 missing files. 885 calls ran inline `jq`, `node -e` or `python3 -` over JSON
(347 the orchestrators'), and 45 of those failed.

## Ranked shapes

`orch` is the share of calls made by the two orchestrator sessions. Example ids are CLI session ids (first 8).

| # | Shape | Calls | Sess | orch | Fail | Overlaps | Verdict |
|---|---|---|---|---|---|---|---|
| 1 | `gh api pulls/N --jq '<hand jq>'` (`.head.sha` 70, `.labels` 41, `.merged_at`/`.merged` 48, `.draft` 25, `.state` 23, `.mergeable_state` 23) | 120 | 17 | 81 | 8 | `ci-watch.mjs --pr N --once` also resolves CI; `pr-board.mjs --pr` skips merged and closed PRs | **Built**: `pr-line.mjs <n>… [--files] [--json]` |
| 2 | `gh api issues/N --jq` (`.body` 48 calls in 16 sessions) | 83 | 21 | 29 | 5 | `gh-comments.mjs --issue N --last 0` prints title, state, labels, body | **Doc row added** (unknown: 16 sessions used the tool, 16 hand-read the body) |
| 3 | `for n in …; do gh api …; done` read loops | 20 | 12 | 8 | 15 | `bash-guard` poll-loop rule (23 refusals in all; sibling note R1-10 counted 8) | **Built in part**: `pr-line.mjs` takes many numbers. **Proposal (PROTECTED)**: the guard passes a `for` over a literal list with no `sleep` |
| 4 | `actions/runs/N/jobs --jq` → `actions/jobs/N/logs \| sed \| grep` (distinct calls; by segment: jobs 45, run 34, logs 25) | 91 | 9 | 57 | 8 | `ci-watch.mjs --failures-only --tests` needs a PR or sha; `train-status.mjs` prints only the `= merge-train` line | **Built**: `job-log.mjs <job>… \| --run <id> [--job <re>] [--list] [--grep <re>] [--save <dir>]` |
| 5 | inline `node -e` / `python3 -` over JSON | 387 | 33 | 147 | 14 | each `--json` reader; `pr-board.mjs --brief` | Mostly rows 1, 4, 6, 7. No one script |
| 6 | python heredoc appending one line above the footer of `scratch/orch/OVERNIGHT.md` | 67 | 1 | 67 | 1 | none | **Proposal**: `status-board.mjs --log "<line>"` (ROUTINE): stamp, insert above the footer |
| 7 | `node -e` / python edits of `scratch/orch/sessions.json` (register a launch, mark archived) | 51 | 6 | 46 | 2 | `brief.mjs render --sessions` reads it; `orch-restore.mjs` rebuilds it | **Proposal**: `brief.mjs register <slug> <session id> [--archived]` (ROUTINE) |
| 8 | `tail`/`cat` of `/tmp/claude-0/…/tasks/<id>.output` | 55 | 18 | 26 | 1 | `tooling-fast.mjs --last`; the task-end notification carries the result | No script. The floor's own `--last` is known (76 calls, 25 sessions) |
| 9 | `gh api -X POST issues/N/comments` | 47 | 8 | 39 | 5 | `gh-post.mjs --pr\|--issue <n> --body-file` (32 calls, 22 sessions, workers only) | **Proposal (doc)**: the orchestrator brief names `gh-post.mjs`; all 5 failures were the guard unable to read a body |
| 10 | `gh api -X POST issues/N/labels` | 43 | 22 | 17 | 0 | the steward one-label recipe | None. It works first time |
| 11 | `gh api pulls/N/files --jq '.[].filename'` | 32 | 9 | 23 | 2 | `config-paths.mjs --pr N` (13 calls, orchestrators only) | **Built**: `pr-line.mjs --files` (paths with `+adds -dels`) |
| 12 | `brief.mjs render … \| head \| grep -v \| awk \| sed` to cut the prompt out of the render | 20 | 2 | 20 | 0 | `brief.mjs render` | **Proposal**: `brief.mjs render --prompt-out <file>` (ROUTINE) |
| 13 | `commits/SHA/status`, `actions/workflows/land.yml/runs`, `pages.yml/runs` (is the gate, the train, the deploy moving?) | 28 | 3 | 26 | 0 | `pr-board.mjs` MERGE column, `train-status.mjs`, `land-stall.mjs` (5 calls) | **Proposal (doc)**: the orchestrator brief's routine names those three |
| 14 | `sed -n a,bp`, `grep \| head`, `cat` as file readers and output filters | 1,781 | 39 | 277 | 39 | the Read and Grep tools; steward §Push | None. The rule exists; a hook would cost more than it saves |
| 15 | `open-pr.mjs --help` before the first open | 17 | 17 | 0 | 0 | steward §Open 2 gives the call | None. One cheap read per worker |

Examples: row 1 `8e73f7e1` (ten `pulls/N --jq` reads in a row) and `8ddec785`; row 3 `8ddec785` 15:25Z
(`for n in 9284 9281 9279 9278; do gh api issues/$n --jq .body`, refused); row 4 `8ddec785` 14:49Z (the merge train
job id by `--jq`, then its log through `sed 's/^.\{29\}//' | grep -vE "^##\[" | grep -E "=|#9394|idle|car"`),
`caa0e4be`, `8fccb9cd`; rows 6 and 7 `8ddec785` 15:17Z to 15:52Z; row 9 `d6745514` (twelve comment posts in a row).

## Built in this PR

| Tool | Replaces | Cost |
|---|---|---|
| `node tools/ci/pr-line.mjs 9444,9428 '#9399' [--files] [--json]` | rows 1, 3, 11 | one REST read per PR (two with `--files`); 2.8 s for two PRs here |
| `node tools/ci/job-log.mjs <job id>… \| --run <id> [--job <re>] [--all] [--list] [--grep <re> [--context N] [--max N]] [--tail N] [--save <dir>] [--json]` | row 4 | one read per job, plus one for `--run` |
| `node tools/ci/session-transcript.mjs <page.txt>… --tally bash-shapes [--top N] [--json]` | this note's own scratch script | pure over saved pages |

`pr-line.mjs` prints ci-watch's PR line (imported, one format) and adds `merged=<ISO> as <sha8>` on a merged PR.
`job-log.mjs` reuses ci-watch's `jobLog` and `testLines`: with no `--grep` it prints the failing test titles and the
tail up to the last `##[error]`; with `--run` it reads the failed jobs unless `--job` or `--all` picks others.
Both are read-only and ROUTINE config paths. Neither cancels, re-runs or dispatches anything.

## Proposals not built

- Row 3, PROTECTED (`.claude/hooks/bash-guard.py`, Bryce's tap): 15 of 20 read loops were refused as poll loops. A
  `for` over a literal list with no `sleep`, `until` or `while` is not a poll.
- Rows 6, 7, 12 are ROUTINE (`status-board.mjs`, `brief.mjs`) and orchestrator-only. Together 138 calls in the two
  orchestrator sessions. They were left out because both files have open PRs and the orchestrator should pick the
  CLI it wants.
- Rows 9 and 13 are one paragraph in `.claude/skills/dispatcher/references/orchestrator-brief.md` (PLAIN).
- The 19 `APEX_SUBAGENT` refusals are the hook working as written; each cost one resend. The agent cards say so.

## Round 2 — every tool call, three lenses

Bryce asked (19:10Z) for a deeper hunt with subagents. Three read-only agents re-read the same 221 pages as 5,555 tool
calls of every kind (not only Bash), one lens each. Their scripts and outputs: `artifacts/tmp/bash-mining/{results,chains,failures}-slice/`
(scratch, not committed). Rows the first round already holds are left out.

| # | Lens | Finding | Calls | Sess | Proposal | Class | Status |
|---|---|---|---|---|---|---|---|
| R1 | result | `tooling-fast --last \| tail` / `\| grep FAIL` for the verdict and failing names | 76 | 25 | `tooling-fast --last --names` | ROUTINE | proposal |
| R2 | result | `ci-watch --pr N --once \| tail`; `--failures-only` used 9 times | 37 | 25 | doc: steward wake and routines name `--once --failures-only` | PLAIN | proposal |
| R3 | result | `gh api issues/comments/<id> [\| grep]` after a notification named it | 26 | 10 | `gh-comments --comment <id> [--grep re]` | ROUTINE | **built** |
| R4 | result | config review: PR diff through `grep`/`awk` plus inline `isProtectedConfigPath` | 43 | 7 | `config-paths --pr N --diff` | ROUTINE | proposal |
| R5 | result | issue body to checklist rows; `pr-board --json` re-read 3+ times | 36 | 14 | `gh-comments --issue N --rows`; `pr-board --fields` | ROUTINE | proposal |
| C1 | chain | template `cat` → write body → `open-pr` (1-44 calls) | 30 | 26 | `open-pr --body-init <file>` | ROUTINE | proposal |
| C2 | chain | 2-4 `gh-body` runs in one call; `--set "head: …"` and `sed -i` on the body | 36 | 21 | doc: gh-body already applies ops in one PATCH and has `--head` | PLAIN | proposal |
| C3 | chain | unsubscribe → `ship-pr` → `owner: landing` → `brief send` → `send_message` → `delete_trigger` | 25 | 23 | `ship-pr --handoff "<note>"` writes the lease and `next:`, prints the UNOWNED args | ROUTINE | proposal |
| C4 | chain | `ci-watch --once` and `needs-sync` in one call | 22 | 17 | `ci-watch --once --sync` | ROUTINE | proposal |
| C5 | chain | worker start-up: session-status, then `git branch`/`log` (repeats it), then the issue by hand | 19 | 19 | `session-status --issue N [--member k]` | ROUTINE | proposal |
| C6 | chain | green ci-watch → `gh-body --tick … --evidence` copied by hand | 20 | 18 | `gh-body --tick-ci <prefix>` | ROUTINE | proposal |
| C7 | chain | new test: edit `groups.json` → `gen-test-groups` → `merge-hygiene --fix` | 17 | 9 | `gen-test-groups --add <file> --group <g>` | PROTECTED | proposal |
| C8 | chain | orchestrator routine: land-stall, pr-board, ready-sweep, queue-depth, reap, each cut by `tail` | 32 | 6 | `tools/ci/routine.mjs light\|full` | new | proposal |
| F1 | failure | `open-pr` on umbrella #8584: `--member` takes digits only, the claim parser reads comment/PR numbers as members, stale claims refuse; 4 of 5 then opened by hand | 21 | 14 | `open-pr`: letter ids, claimant age and liveness in the refusal, `--supersede <url>` | ROUTINE | proposal (bug) |
| F2 | failure | subagent report-contract refusal names the first missing part only, cuts the row at 160 chars | 16 | 9 | `.claude/hooks/subagent-contract.py`: name the failed part, list all missing lines | PROTECTED | proposal |
| F3 | failure | classifier denials: a write chained with a second act (3 of 10) | 10 | 6 | doc: one act per call, description cites D-064 or the grant | PLAIN | proposal |
| F4 | failure | raw `gh api …/issues` creates in shell functions the guard cannot read | 21 | 5 | `gh-post --new-issue --title <t> [--label l] --body-file <f>` | ROUTINE | proposal |
| F5 | failure | `sync-pr --onto-red-tip` by a non-fixer; only the classifier stopped it | 1 | 1 | `sync-pr`: refuse unless the PR carries `deploy:red` | ROUTINE | proposal |
| F6 | failure | `ci-watch --once` exit 124 on `running` read as a timeout | 1 | 1 | usage names every exit code | ROUTINE | **built** |
| F7 | failure | bash-guard poll-loop message names `subscribe_github_ci`, which does not exist | 23 | 13 | name `subscribe_pr_activity` (adds to row 3) | PROTECTED | proposal |

Also seen: apex-lsp was called 6 times against 703 `sed`/`grep` reads (a code-nav doc question, not a script);
`ReadNotifications` carries a fixed ~1.4 kB preamble per read and `archive_session` returns the whole record (harness,
not repo). Pipes on already-small outputs (`session-status --summary | head -30`, `gh-body | tail -1`) are habit,
not a size problem. Cost not in the rank: agent sessions and `LAND_TOKEN` share one user REST quota, so every hand
`gh api` read competes with the merge train (orchestrator, 19:17Z); one call per answer (rows 1, 3, R3, C4) also
saves quota, and per-session `gh api` volume should be measured next. Next cheapest after the two built: C2 and R2 (doc lines), F5, C4, R1.

## Limits

- Page caps: the two orchestrators were read to 30 and 24 pages, several workers to 10 or 12; older turns of those
  sessions are missing. Three sessions stopped early on pages that returned another session's events.
- A few short last pages came back inline and were not saved. The count is a floor.
- The orchestrator's local transcript was not on this machine; its cloud transcript was used.
- One day, one fleet shape. Row counts for the orchestrator are from two sessions.
- Wall time is not in the rank: almost every repeated shape is 0 to 4 s. The cost is turns and context, not seconds.
