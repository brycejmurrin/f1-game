# Fleet transcript review, 2026-12-10: where each role spends its time

Kind: measurement · Was due: 2026-12-24

Archived 2026-12-21 (#14323), not re-measured: a finished one-off review. The figures keep their original date.

TASK fleet-transcript-review (Bryce's ask, 2026-12-10 ~20:20Z: pull transcripts from sessions and their subagents,
review how workers, sentinels, orchestrators and reviewers work, where they wait, what should be a skill or a script,
and whether transcripts can be pulled efficiently and stored). Seven read-only Opus subagents each read one role slice
through agent `session-reader` (`ask: audit`). Times are UTC. Session ids are bare. Storage is redacted digests only
(Bryce's choice): the raw `list_events` pages stay in gitignored `scratch/` and are not committed anywhere.

## Coverage

30 sessions, 139 saved pages, $387.74 of `get_session` cost, 3,099 tool calls. Per-session numbers:
`docs/notes/fleet-digests-2026-12-10/<slice>.md`, written by `node tools/ci/transcript-digest.mjs`.

| Slice | Sessions | Pages | Cost | Tool calls | Not read |
|---|---|---|---|---|---|
| orchestrator | 2 | 24 | $221.17 | 613 | older pages of both remain |
| reviewer (Judge) | 2 | 9 | $43.40 | 205 | none |
| sentinel | 3 | 21 | $28.73 | 320 | 1 of 12 pages of the long Sentinel |
| worker, code | 5 | 26 | $46.64 | 527 | session_01BEw9UGCyvJWEdv98Y5wj5J (pages withheld) |
| worker, docs | 6 | 13 | $12.49 | 269 | none |
| sync / continue / train | 6 | 14 | $13.65 | 244 | none |
| subagents of sessions | 6 | 32 | $21.66 | 921 | one planner session was not paged |

Fleet lines from `retro-stats`, window `--since 2026-12-07T20:30:00Z`, verbatim:

```
= conflicts 458 PRs landed · 27 synced · 28 syncs: 10 conflicted, 16 clean (a clean sync was not needed for the merge itself), 2 unreplayable
= boarding 673 cars over 162 trains · p50 38m · p90 2.1h · max 10.3h
= queue 112 jobs in 4 runs · p50 13s · p90 1m · max 2m
```

Caveats. The slices used `session-transcript.mjs`, which called 11 of the 30 sessions `MISATTRIBUTED` (finding 1); the
slice notes treat those as unread, and the digests read 29 of them with the narrower check. The orchestrator window is
53 minutes of Wizard 2. Costs are session totals, not per finding, unless a finding says so.

## The transcript tooling question

Bryce asked whether there is an efficient way to pull transcripts and store them. Before this PR there was not:

- `list_events` is an MCP tool, so each page is one model call that a session then saves by hand. A slice agent spent
  57 tool calls and 180k tokens to read 6 short sessions.
- `session-transcript.mjs` digests one session's pages; nothing took a list of sessions, and nothing produced a
  version safe to commit to a public repo.
- There is no per-subagent session id or cost in `list_events`; subagent work is only visible as threads inside the
  parent's pages.

This PR adds `tools/ci/transcript-digest.mjs`:

```sh
node tools/ci/transcript-digest.mjs scratch/<run>/*.manifest.json --out docs/notes/<digest dir>
node tools/ci/transcript-digest.mjs --check docs/notes/<digest dir>/*      # exit 3 on a leak
```

A manifest names a slice and, per session, its `get_session` fields and the saved page paths. The output per session
is counts and names only: turns, active and idle minutes, context size, tool tallies, the first word or script path of
each Bash command, skills, subagent thread splits, denials by tool, and repeated Bash shapes. No prompt, reply, tool
output or command argument is written. Every written string passes `redact` (emails, tokens, URLs, home paths), and the
tool refuses to write when `leaks` still finds a pattern. `--check` runs the same scan over any file.

What it does not do: fetch. The pages still come through `list_events` in a session. A fetch step needs the session API
outside the MCP tool, which no script in the repo has (issue filed, finding 1).

## Findings, ranked

Each row is cause, evidence and fix. The issue column is filled in the PR body's list.

### 1. The transcript reader refuses a third of real sessions

- Evidence: `= transcript MISATTRIBUTED` (exit 3) on 11 of 30 sessions. Two causes, both false positives.
  Late non-conversation events: an archive `end_session` control event, `env_manager_log` or `system` event lands
  9 to 37 minutes after `updated_at` (4 of 6 docs workers, 1 code worker, 1 sentinel page, 1 hunter).
  Cost lag: the newest page's cumulative cost is above `get_session`'s figure (Judge $36.87 vs $34.81, Judge 2 $8.91
  vs $8.59, Wizard $207.86 vs $188.70, one sync session $3.83 vs $3.69).
- Sessions: session_01BEw9UJcNQMyu6JTamcnAWo, session_01BEw9UKkKQpnTY7bsZMf74L, session_01BEw9UKorjKU3mF7C5gxH7g,
  session_01BEw9UF4VuN7oZyNdbxHcQt, session_01BEw9UHdvtNmtcUSL1jCneb, session_01BEw9UGwexfFQEf12HGPpPt,
  session_01BEw9UFieb8PPEfkHJSsY9g, session_01BEw9UFmP3BK8CEmD2cHV9U, session_01BEw9UGCyvJWEdv98Y5wj5J,
  session_01BEw9UFLNPYjscM7N54D8iG, session_01BEw9UFYB42kqPAfHK4kuzq.
- Fix: in `attribution()` of `tools/ci/session-transcript.mjs`, test only conversation events (user, assistant,
  result) against the window, and treat a cost overage as a warning when the pages carry exactly one runtime session
  id. `transcript-digest.mjs` already does this (`attributed`); the fix is to move it into the shared function.
  Also: `--digest` prints "older events remain" when the last page came back inline.

### 2. The orchestrator compacts every 16 to 23 minutes

- Evidence: 3 automatic compactions in 53 minutes, each at 224k to 227k tokens and 53 to 57 s long; about 7 in its
  first 2 hours. Context restarts near 68k and grows 7k to 9k per minute. Feeders in the window: Bash results 219k
  characters over 180 calls, `ReadNotifications` 107k over 24, `archive_session` 81k over 24 (a full session record per
  archive), one `list_sessions` 37.7k, 26 launch prompts about 76k. The previous orchestrator cost $188.70 over 14.4 h.
- Sessions: session_01BEw9UJ1vTaMfSrzScQxiGj, session_01BEw9UFieb8PPEfkHJSsY9g.
- Fix: one-line wrappers for launch and archive, a notification digest step in the dispatcher routines, and a planned
  `STOP AT` for the orchestrator brief.

### 3. Half of every sentinel's wakes do nothing

- Evidence: 40 of 76 turns and about 50 of 100 turns are null wakes at about $0.07 each, roughly $6.4 of $12.5 read.
  The digests show 67 of 76 and 85 of 102 turns at 3 steps or fewer. Causes: `subscription.created` echoes (29 and 32
  subscribes) and about 12 `WATCH` lines re-sent by the orchestrator after the worker had sent the same line. Context
  is 120k to 223k on every wake; 2 compactions in 94 minutes.
- Also: 11 of 19 Bash calls are hand `for … gh api pulls/N` reconcile loops, 0 `ci-watch.mjs`, 0 `pr-board.mjs` in
  the long Sentinel. A 29-minute coverage gap: the watcher was archived at 07:05:56Z, the next sentinel started at
  07:34:36Z, and #10198 went red at 07:22Z unwatched.
- Sessions: session_01BEw9UFyx62hWdB3mHokZt1, session_01BEw9UFLNPYjscM7N54D8iG, session_01BEw9UJrMmoZxAKDvs7B7EW.
- Fix: `WATCH` comes only from the worker; a `tools/ci/sentinel-reconcile.mjs` that prints one line per watched PR;
  the watch list in a scratch file with a lower `STOP AT`; no archive of a sentinel before its successor reports.

### 4. Ratchet fragments cost more time than any other single thing in code work

- Evidence: about 240 minutes across 2 code workers; the ratchets test was red at the floor in 4 of 4 code workers;
  `protect-files` refused a hand-written `ratchets.d` fragment twice (no route-around). In sync work the pre-commit
  guards went red on the merge commit over the branch fragment in 2 of 3 conflict syncs (2.5 to 4 minutes each), and a
  third session re-booked its fragment twice.
- Sessions: session_01BEw9UGtm56LKBiSKiSzQK3, session_01BEw9UFWHSWRsVHWa9mxgdv, session_01BEw9UFYnG25GepwKeEEEYQ,
  session_01BEw9UH8nBirUbwoySQMuR7, session_01BEw9UJDNYe1XRbr5Z98Bxi, session_01BEw9UHSXHMhYQivre6E6Z8,
  session_01BEw9UK3UzwETHqDggrSfak.
- Fix: `node tools/check/ratchets.mjs --explain` that names the metric, the owner fragment and the one command to
  run; a steward reference for a ratchet red; `sync-pr.mjs` restores the branch fragment on a conflict hand-back.

### 5. Models do not follow the D-072 table

- Evidence: 5 of 6 docs workers ran Opus with no `MODEL:` line in the brief (Opus mean $2.08, the one Sonnet $0.54).
  All 6 sync and continue sessions ran Opus ($13.65); 3 of the 5 read ones were appended-test or decision-number
  conflicts that fit the Sonnet `sync` row. 2 of 4 code workers (#10311, #10171) fit the Sonnet single-module row.
  Hunter mains on Opus cost $4.28 to $5.22 against $1.99 for the Sonnet groom of the same shape.
- The standing sync worker was not used: three cold Opus sessions were created within 6 seconds for one train's
  fallout, $5.47 together, each with a 108k first turn.
- Sessions: the worker-docs and sync-train slices, session_01BEw9UFYnG25GepwKeEEEYQ,
  session_01BEw9UH8nBirUbwoySQMuR7.
- Fix: `brief.mjs render` refuses a brief with no `MODEL:` line and defaults an all-docs OWNED list to Sonnet;
  post-train conflicts go as `SYNC #<n>` messages to one standing Sonnet sync worker.

### 6. Every brief is hand-patched after `brief.mjs render`

- Evidence: 15 `render` runs followed by 15 `sed -i` patches of the ASK, STOP and MESSAGE lines; all 26 launch
  prompts carry a literal orchestrator session id, which the header of `tools/ci/brief.mjs` forbids because a rotation
  then strands the workers. 4 issues reached launch without a `Files (OWNED):` line and were re-groomed by hand
  (#10533, #10470, #10500, #10536).
- Session: session_01BEw9UJ1vTaMfSrzScQxiGj.
- Fix: a `--grant "<words>"` option on `render` that writes the ASK line; `lint` runs on the final prompt in the
  launch step; issue filing runs the `spec` refusal check before posting.

### 7. Subagent hand-backs are rejected for their shape

- Evidence: 24 `SubagentHandback` contract rejections in the digests (11 across the 5 sessions of the subagent
  slice: wrong row shape 7, scout KNOWN cap 2, missing `tools used:` 1, pr-reviewer row 1), and a `pr-reviewer`
  hand-back failed once in 4 of 4 code workers. 3 `pick-tests.mjs` calls by subagents were refused.
- Sessions: session_01BEw9UFYB42kqPAfHK4kuzq, session_01BEw9UH8iDPxsjuHTGHERfD, session_01BEw9UFwayBmtnDco66KCAr,
  session_01BEw9UHwQM9Hh4U4JFMM5GQ, session_01BEw9UHFvokqF7c1jvqJqS9, session_01BEw9UGwexfFQEf12HGPpPt.
- Fix: one filled example row in each agent card, and the hook prints the corrected row shape in its refusal.
- Related: subagents grep where the card says lsp (finding-verifier lsp 0 to 2% against grep 45 to 51%; code-hunter
  lsp 4 to 13%).

### 8. The push and land flow is the same hand sequence in every session

- Evidence: per code worker, `tooling-fast --bg` 6 times, `wait-for` 6 to 9, reading the task output 9, `--last` 7,
  stop and restart 3. Docs workers spend about 30 s editing inside a 5.8-minute session, and 25 s inside 15.5 minutes.
  `ship-pr` refused the first try over the Closes line in 2 of 4. `open-pr` was probed with `--help` or `--dry-run`
  3 to 4 times. 34% of code-worker turns (22 of 65) are idle wakes of 5 steps or fewer at $0.10 to $0.30.
  A comment-only JS diff took the code path (12.1 minutes of CI).
- Fleet tallies over 30 sessions: `grep` 350, `sed` 177, `gh api` 147, `for` loops 81, `cat` 70, python heredocs 36.
- Fix: `tooling-fast --await` (start, wait, print the verdict in one background call); one `docs-pr.mjs` for a
  prose-only change; a docs tier in `pick-tests` for a comment-only diff.

### 9. Board and issue upkeep is hand-rolled `gh api`

- Evidence: 82 of 181 orchestrator Bash calls are `gh api … --jq`, 28 of them writes; 19 edits of the Board block
  file and 12 comment PATCHes; 2 "body unreadable" guard refusals retried in 4 to 8 s without the cure the hook named.
- Session: session_01BEw9UJ1vTaMfSrzScQxiGj.
- Fix: `tools/ci/board-log.mjs --launch <n> --model <m> --session <id>`, idempotent per row.

### 10. A conflicted sync is finished by hand every time

- Evidence: in 3 of 3 conflict syncs `sync-pr.mjs` stopped within about 5 s ("real conflicts") and the session ran
  `git branch -D … && git merge origin/<deploy>` itself. CI wait is 10.7 to 16.5 of 19 to 30 minutes of wall time; the
  Actions queue is not the cause (p90 1 minute). Land label to first train took 1.4 to 5.8 hours for cars red on the
  tip, and one CONTINUE session started 56 minutes after the train's comment.
- Sessions: session_01BEw9UJDNYe1XRbr5Z98Bxi, session_01BEw9UHSXHMhYQivre6E6Z8, session_01BEw9UK8rhiXhK949Db9snJ,
  session_01BEw9UK3UzwETHqDggrSfak, session_01BEw9UFFyUUjMqdqeuxQF94.
- Fix: `sync-pr.mjs --leave-conflict` leaves the merge in place on the PR branch and lists the unmerged files; the
  ready sweep runs `needs-sync.mjs` on every `land` PR after each train.

### 11. The reviewer repeats a review the worker already ran

- Evidence: 4 ships in 11 hours (about $8.70 a ship) with a 281-minute comment gap; all 4 to 5 REVIEW verdicts had 0
  blockers and duplicated the worker's own pre-ship `pr-reviewer`. The REVIEW comment was missing or inconsistent
  (#10250). A read-only Judge held an unpushed code branch. Adopt to merge took 37 to 172 minutes.
- Sessions: session_01BEw9UHdvtNmtcUSL1jCneb, session_01BEw9UGwexfFQEf12HGPpPt.
- Fix: `ship-pr` writes one fixed line, `REVIEW <sha7> blockers=N nits=M agents=K`; the Judge skips its subagent
  review when the body records a verdict on the same head.

### 12. A red train car cannot be re-owned through the tools

- Evidence (reported by the orchestrator for #10420 and #10493): `gh-body --adopt` refuses a `landing` lease until
  its until-time, even with `land` removed and the owner archived. Steward §After land allows the re-own; the tool has
  no route. The classifier denied the worker's `land` removal and lease rewrite, and it needed Bryce's approval.
- Session: session_01BEw9UJ1vTaMfSrzScQxiGj.
- Fix: `gh-body --adopt` accepts a `landing` lease when the PR has a red check, a refused gate or a conflict.

### 13. Two orchestrators were live after a rotation

- Evidence: the old orchestrator stayed attached and relayed Bryce's asks 3 times in 4 minutes; the new one had to
  reason out not launching #10533 twice. 76% of orchestrator wakes are worker traffic; 15 of 38 inbound messages are
  `UNOWNED` hand-backs handled with the same three steps.
- Sessions: session_01BEw9UJ1vTaMfSrzScQxiGj, session_01BEw9UFieb8PPEfkHJSsY9g.
- Fix: a rotation step in the dispatcher routines: the predecessor posts one pointer and stops relaying.

### 14. Smaller rows (notes, no issue)

- 43.5 minutes dead on `org_container_limit` provisioning (session_01BEw9UFWHSWRsVHWa9mxgdv).
- The local floor misses the vm-b digest suites: 2 CI reds, about 45 minutes (session_01BEw9UGtm56LKBiSKiSzQK3,
  session_01BEw9UH8nBirUbwoySQMuR7).
- A PR subscription was lost after a container restart (session_01BEw9UFWHSWRsVHWa9mxgdv).
- A Sonnet worker used the built-in SendMessage (2 failures) before the MCP `send_message`
  (session_01BEw9UKoFXceTbpe8Q6zvFv).
- A hunter session's `failed` status was a false alarm; its output was posted (session_01BEw9UFYB42kqPAfHK4kuzq).
- Every launched session starts at about 109k tokens of first-turn context, whatever the task: a 35-call sync pays
  the same as a multi-file code change.
- Denials were handled correctly everywhere read: no re-worded retry of a classifier denial, no route-around.
  No transcript read looked like it carried a secret.

## What went well

- Launch throughput: 26 sessions in 50 minutes, median 1.7 minutes per brief.
- Ask to act: `UNOWNED` to archive median 10 s; routine `config-ok` in 17 s. The slow cases wait on Bryce (5.8 and
  11.6 minutes).
- 0 reds after push in all 5 read sync sessions; subagent models matched their cards.
- One `send_later` backstop at a time works as designed in workers and sentinels.

## Method

1. `list_sessions` for the last 72 hours, sorted into role slices by title and tag.
2. One Opus subagent per slice: `get_session`, `list_events` pages saved under `scratch/fleet-review/`, then
   `session-transcript.mjs` and `retro-stats.mjs` for every number. Each wrote a slice note and a manifest.
3. `transcript-digest.mjs` over the seven manifests wrote the committed digests; `--check` passed on each file.
4. Findings were ranked by cost or minutes across the fleet, then by how many slices showed them.
