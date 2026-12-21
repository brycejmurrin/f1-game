# Transcript audit, 2026-12-08: where workers stall

Kind: measurement · Was due: 2026-12-22

Archived 2026-12-21 (#14323), not re-measured: a finished one-day audit that nothing cites. The figures keep their original date.

TASK transcript-audit-2026-12-08 (Bryce's ask, 2026-12-08 02:36Z: "pull the last 24 hours of Claude session
transcripts … see where workers are getting stuck, wasting time, blocking, using wrong tools"). The window is sessions
created or active since 2026-12-07 02:40Z. Times are UTC. Each session id below drops the `session_017Yzwx` prefix.
The fix list is the survey issue; this note is the evidence.

## Method and coverage
- **Roster.** `list_sessions {mine:true}` returned 143 sessions in the window, so the audit reads a **sample of 44**.
  The sample is stratified: long workers, the FAILED bucket, sessions named in known complaints, the newest wave,
  fast sessions for contrast, and the orchestrators and sentinel. The roster file is gitignored
  (`scratch/transcript-audit/roster.json`).
- **Reading.** Nine `session-reader` batches of five sessions saved `list_events` pages (100 events each, 2 to 4 pages
  per session). The pages were digested only through `tools/ci/session-transcript.mjs`, using
  `--digest`, `--tally skills,cache-breaks`, `--tally agents`, `--only errors`, `--ctx` and `--grep` for waits and
  denials. No raw page was read. `list_events` was refused 0 times and 0 transcripts were MISATTRIBUTED.
- **Blind spots.** 11 long sessions' first 20 to 40 min are past the page cap. Evidence gives time plus tool-use id
  (digest rows carry no event uuid).
- **Grounding.** Files referencing each symbol, tools/tests/.claude (`grep -rlw <sym> <dir> | wc -l`):
  session-transcript 3/4/3, child-health 5/6/3, bash-guard 14/17/26, mcp-browser-guard 1/3/11, context-cap 1/7/9,
  protect-files 1/7/9.

## Aggregate (44 sessions read; 40 workers)
| measure | value |
|---|---|
| Cost read (get_session `usage.cost_usd`) | $277.64 over 41 sessions. Workers $205.75 (mean $5.14). Setup orchestrator $71.89 (4 h 40 m). Current orchestrator $87.29 (4 h 16 m). Sentinel $36.17 (9 h). |
| Cost per land-requested PR (sample) | about 27 PRs reached `land` for $205.75 of workers, about $7.6 each. `merged_at` was not read back. |
| Bash families (worker main threads) | `sed -n` / `grep -n` / `python3 -` reads and edits ≫ tooling-fast/wait-for > git > gh-body > gh api. Max: wnvU4GC 91, w52ZUjB 81. |
| MCP | claude-code-remote: subscribe, unsubscribe and send_message in every worker. apex-tools: 3 sessions. chrome-devtools and playwright: 0. |
| apex-lsp vs grep | Worker main threads: lsp 0 in 27 of 40, and ≤ 4 in the rest. pr-reviewer: lsp ≤ 1 vs grep 2 to 21 in 16 runs. Gardener main: lsp 30 vs grep 24 (the only lsp-first session). |
| Skills | steward in most workers; domain skills 4 times; about half loaded no skill on the pages read. |
| Subagents | pr-reviewer in 19 sessions, code-hunter 5, prior-art-scout 4, finding-verifier 4, gardener 1. |
| Compaction | 16 of 40 workers peaked at 221 to 224k and compacted 1 to 2 times. The window is 300k with autocompact at 224k (`autocompact_state.source: env`); the orchestrator and sentinel are the same. |
| Turns ending without the final report | 1 of 44 (z9ASLTC6, F8 below). 3 more ended FAILED after a hook refusal (row 6). |
| Quota / overload fallbacks | 0 (rate_limit `allowed`; `last_served_model` equal to configured in every row read). |
| Waits | No sleep or poll loop ran: every one was refused. Long gaps were background floor waits (13 to 50 min) and draft-CI waits (up to 54 min). |

## Known complaints, tested
| complaint | verdict | evidence |
|---|---|---|
| #9173 F4: repo not attached at launch | **Confirmed** (1 of 44) | wUZALqg 21:10:06, `add_repo {access:push}` denied by the auto-mode classifier. Ended BLOCKED after 84 s, $0.65. |
| #9173 F8: send_message permission prompt strands a report | **Confirmed** (1 of 44) | z9ASLTC6 (Haiku): send_message tool_use toolu_01RRX9zdziscx1bPHWbzF18v at 19:18:32 was held by control_request c403dd35 ("This connector call requires your approval", `held_by_session_service:true`). The session was archived at 19:20:26 and the report was never delivered. The other 43 sessions' final send_message calls show `accept/classifier`, not held. |
| #9190 F10a: bash-guard flags bounded loops | **Confirmed**: 14 refusals in 11 sessions, 12 of them bounded | See row 1. Reproduced in this session at 02:45 on `for n in 9190 9237; do gh api …; done`. |
| #9237: draft CI reported passed while checks were skipped | **Not found for #9237**; a near miss elsewhere | xCzJw9N event cd667486 at 02:34:30 says "#9234's draft run passed" from ci-watch "ci passed (32 jobs, 0 failed, 19 skipped)", with the skipped count dropped from the claim. #9237 itself was never reported green. |

## Findings, ranked (time lost × sessions)
Severity counts are events and sessions in the sample. A fix home under `.claude/` or `tools/` is outside this PR's
scope, so the fixes go to the survey issue.

1. **Poll-loop false positives (bash-guard rule 6).** 14 refusals in 11 sessions. 12 were bounded `for` loops over a
   literal list of `gh api` reads (2 to 4 PRs, job ids or labels).
   - Evidence: w52ZUjB 01:09:11 toolu_01NPYPFH8LdKxoohjLQrGAUT; xzCtmeu 00:56:27 toolu_01PyDg4NoigtmJjZi195UUCp;
     ynZSERG ×3 (00:39:08, 00:40:28, 00:40:41); vQUpRAd 01:05:17; vNEP1UZ 17:09:55.
   - Only 2 were real polls: yJxmBQQ `sleep 20` at 01:07:20, and vCyWenw at 17:08:24.
   - Cost: a re-plan turn each, and in viEQtze and ynZSERG the refusal was the last event before FAILED (row 6).
   - Root cause: `_poll_body_tool` (`.claude/hooks/bash-guard.py:820-889`) treats `gh api` in any loop body as a poll.
   - Fix: allow `for x in <literal words>` with no sleep in the body (bounded by construction), and keep refusing
     `while`/`until`. Home `.claude/hooks/bash-guard.py`, plus its test.
2. **Report-contract denials of subagent hand-backs.** 30 denials in 18 sessions: pr-reviewer 19, code-hunter 8,
   finding-verifier 1, gardener-run 5 (ytnFMmq, 01:11:33 to 01:14:57). Almost all succeeded on the retry.
   - Evidence: z2QdLPU 01:48:15 toolu_01BKiDGd7ipfZ3fvsoXJmyYi; xuZquW2 18:35:00 toolu_018esXZeeKrA2dmkwnKsz5K2;
     viEQtze ×3; vCyWenw ×3.
   - Root cause: the row regexes in `.claude/hooks/subagent-contract.py:44-88` are stricter than what models emit
     first (the cards show the same shape, so the first try drifts).
   - Fix: on a denial, print the first non-matching row next to the shape. Also accept the common drift (a missing
     `test:` field, `-` for `—`), or normalise it before matching. This is #9173 F9, still open. Home
     `.claude/hooks/subagent-contract.py`.
3. **Compaction at the 224k autocompact line.** 16 of 40 workers, plus the orchestrator (02:51:26) and the sentinel
   (02:40:22), sat at 221 to 224k and compacted.
   - Evidence: wgs5TFE ×2 (01:10:12, 01:32:42); wLzFX9E peak 224.0k; xAH6TAp 01:41:26.
   - Root cause: autocompact_state is `{effective_window 280000, threshold 224000, source env}`, while briefs say
     `STOP AT start+300k`, a cap above the window that can never fire. Most context is `sed -n`/`grep -n` dumps of
     whole regions (row 9).
   - Fix: set the Worker cap in skill `dispatcher` `references/orchestrator-brief.md` to start+150k (below the
     threshold), or raise the env threshold. This is #9173 F2 for workers.
4. **Container Stop-hook "unpushed commits / uncommitted changes" nags.** About 49 nags in 19 sessions.
   - The majority came while the floor or D-046 legitimately held the push: wgfvAfg 23:50:29, veFHpBv 23:16:49,
     w8kncGe 02:28:01, yggEKUw 02:31:49.
   - Some were false counts: vNuoNHP "85/86 unpushed" from a stale remote ref (21:17:23, 21:34:48); the setup
     orchestrator "111 unpushed" (22:31:12) on a session that makes no commits.
   - vSwQF7C `git branch -u` failed exit 128 at 21:25:31 (no upstream).
   - Root cause: the hook lives in the container harness, not the repo (`grep -rl 'unpushed commit' tools .claude`
     finds only docs). The branch has no upstream at start (#9173 F11).
   - Fix: `session-start.sh` sets upstream and refreshes the remote ref (#9190 F11); report the harness side
     upstream. Home `tools/hooks/session-start.sh`.
5. **Long local-floor gates and floor restarts.** Pushes were held 40 to 50 minutes:
   - vDDu3Mp 18:37 to 19:30; wUtVkho about 40 minutes; xhEBau8 22:36 to 23:12 with 3 restarts after small edits.
   - Floor restarts ×2 to ×3 in 6 sessions: xAH6TAp 01:42 and 01:49; yJxmBQQ, whose kind widened to the full
     1194-file suite at 01:34:38.
   - Root cause: edits landed after the floor started (rule 2 broken), and `--changed` widens on generated or ratchet
     files.
   - Fix: in skill `check-changes`, say that a new edit means queue it, not restart. Make `tooling-fast --changed`
     print why it widened. Home `tools/ci/tooling-fast.mjs`.
6. **FAILED bucket with no error result.** 3 of 4 sampled FAILED sessions (viEQtze, ynZSERG, vCyWenw: two hunts and
   the comb). Each ended right after a hook refusal: poll-loop, contract, or REST-body. The digest shows no error
   result, quota or disconnect.
   - The hunts filed their output, but the FAILED bucket hides that.
   - Fix: the session-reader and child-health card should read `FAILED` with no error result as "last tool refused",
     not a crash; rows 1, 2 and 7 remove the triggers. Home `tools/ci/child-health.mjs`.
7. **REST-write body refused (fail closed) on heredoc bodies.** 5 refusals in 4 sessions: vCyWenw ×2 (17:35:55,
   17:36:24), ytnFMmq 01:16:28, vNEP1UZ 17:12:05, vg89wPf 23:26:58.
   - vg89wPf never retried, so the #7924 release comment is unconfirmed.
   - Root cause: agents write `cat > f <<EOF` and post in the same call, and the guard cannot read the body
     (`bash-guard.py:698`, BODY_CURE at :508).
   - Fix: point BODY_CURE at `tools/ci/gh-post.mjs --issue <n> --body-file`, and add issue comments to gh-post if it
     lacks them. Home `.claude/hooks/bash-guard.py`, `tools/ci/gh-post.mjs`.
8. **Owner-id prefix mismatch (cse_ vs session_).** 4 events in 4 sessions:
   - `ship-pr --apply` refused "owner-only": vQUpRAd 01:04:48, wRwePtu 01:47:02, yB5zByN 02:13:27.
   - w8kncGe posted its adoption comment twice (02:25:20 and 02:25:25).
   - Fix: normalise `cse_<x>` and `session_<x>` to one owner key in the lease parser. Home
     `tools/ci/ship-pr.mjs` and its owner lib.
9. **apex-lsp unused for JS symbols.** Main threads ran 0 lsp calls in 27 of 40 workers. pr-reviewer ran grep 2 to
   21 vs lsp ≤ 1 in 16 runs, though its card lists the lsp tools. Reads go through `sed -n` (up to ×20) and edits
   through `python3 -` heredocs (up to ×15), which also fills context (row 3).
   - Fix: pr-reviewer's card gets one required `lsp_references` per changed exported symbol, and its tally line
     reports lsp n. Home `.claude/agents/pr-reviewer.md`.
10. **config-ok waits end worker turns.** 8 sessions ended waiting on Bryce's `config-ok` tap: wgs5TFE, w52ZUjB,
    xzCtmeu, zpaFoD6, vNuoNHP, xhEBau8, w8kncGe, yggEKUw. In 2 of them a sync voided an earlier tap.
    - This is #9173 F7, still costing taps. Fix in skill `dispatcher`: batch config-ok asks into one orchestrator
      message per wave.
11. **Ratchet churn.** The commit was refused on eagerCodeBytes in vSwQF7C (21:16:26, then floor FAIL at 21:42:40)
    and xCzJw9N (02:31:43). In z2utDak the hook auto-raised by +941 B (01:39:49) right after the agent said it would
    shrink the diff. That is by design (`.githooks/pre-commit:20`, ≤ 20 lines), but the agent is not told.
    - Fix: the pre-commit hook prints `RAISED <ratchet> +N` as the last stderr line, and steward says to look for it.
12. **Small frictions (≤ 3 each).** Foreground `wait-for` past the 120 s tool timeout (zpN7cbx 01:34:27);
    preflip-probe at its cap (veFHpBv 23:40:19, vDDu3Mp 18:50); `apex_ui_inspect` exit 75 behind the floor
    (xgLrHDf 17:21:29); Land HTTP 503, then 54 min idle (wpbg1aK).
13. **Sentinel no-op wakes.** 19 wakes in about 9 h, at least 6 with nothing to report; subscribe churn on #9221
    and #9214 (02:33 to 02:40). $36.17 (#9173 F3, still true).

## Not run
No code fix (scope); 99 roster sessions unread; only the newest 2 to 4 pages per session; `merged_at` not read back.
