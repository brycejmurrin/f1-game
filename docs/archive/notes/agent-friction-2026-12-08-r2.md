# Agent friction retro, round 2 — 2026-12-08

Kind: measurement · Was due: 2026-12-22

Archived 2026-12-21 (#14323), not re-measured: a finished one-day retro. The figures keep their original date.

Refs #8584. Round 1 is `docs/archive/notes/agent-friction-2026-12-08.md` (PR #9403, 17 sessions). This round reads the 36
rotation-2 worker sessions round 1 did not, plus the orchestrator from 13:52Z to 16:48Z, and asks where agents got
stuck, waited, or acted on an assumption. It only reports: every fix below is a row for the orchestrator to launch.
Round 1's rows (R1-1 to R1-14) and #9408's are not re-reported; their recurrences are counted in §Fixed since round 1.

## Summary

- 36 workers: 1360 wall minutes, of which 324 productive (24%), 693 waiting on a floor or CI (51%), 343 friction (25%).
- The biggest cost is still round 1's row 1. The local floor widened to the whole suite 21 times in 19 of the 36
  sessions: 338 minutes, half of all waiting. Its fix (#9410) is written and not landed, and it covers one of the
  four widening causes seen here.
- No fix from round 1 has landed. Nothing has merged since 15:52:29Z: the tip went red on a Pages
  `startup_failure` five seconds later, and at 17:00Z 13 PRs carry `land` behind it (#9398 to #9410, #9416).
- The new time sinks are tooling gaps a worker cannot route around inside its OWNED paths (exact ratchets, floor
  routing, `tests/groups.json`), sanctioned writes the auto-mode classifier denies, and an orchestrator that idles
  or loses findings to its own compactions.
- One premise in this task's brief was wrong, and shows the pattern: the Pages fixer was not idle from 16:12Z to
  16:25Z. It was waiting on a widened 1205-file floor with the right waiter armed; the orchestrator's nudge woke it
  mid-floor and it committed into a red (row 15).

## Method

- Sample: every session the rotation-2 orchestrator (`session_017YzwxwbrT8yxV55GK9N2tn`) created on 2026-12-08 that
  round 1 did not read, found with `list_sessions` and `get_session`: 36 workers in five slices of 7-8, plus the
  orchestrator itself as a sixth slice.
- Read with `list_events {kinds: [user, assistant, result], limit: 100}`, every page of each worker (2-9 pages);
  the orchestrator for 22 pages. Saved pages were digested with `tools/ci/session-transcript.mjs --digest`.
- Six parallel readers (general-purpose subagents on the Opus tier, read-only, no browser), one slice each, one
  fixed row schema, each writing its block to `scratch/r2/<slice>.md`. The parent merged rows across slices and read
  GitHub state itself. It did not re-open raw pages to re-find each quote; see §Limits.
- Minutes lost = the gap between a wrong step and the step that corrected it, or call to result, from event
  timestamps. INFERRED marks a figure that was not timed that way. A floor that ran whole counts whole.
- Rank = minutes × n, where n is sessions (occurrences, for the one orchestrator session). Event ids are the first
  8 characters of the event uuid with its UTC time. Session ids are the 17 characters after `session_017Yzwx`.
- Nothing was sent to, or changed in, any sampled session. No secret or token appeared in a quoted row.

## Sample

Split = productive / waiting / friction, in minutes. Cost was not collected this round.

| Slice | Sessions | Wall min | Split |
|---|---|---|---|
| A: #8584 tooling + Pages fixer | `yvxDP9xqHj163zfrq` (#9416), `ynzUdzK2D8z99LVEh` (#9407), `vNkPWsBxQBMd96g6x` (#9410), `wvmzngcimfa1XuZgW` (#9403), `yfakLpZDnjqdQn5DJ` (#9408), `vSxe3G7epbemwVeG3` (#9399), `vmcoVQJp6n9hc29WF` (#9405) | 219 | 52 / 95 / 72 |
| B: 15:27Z wave | `wc5MViptpq2uYADGP` (#9401), `xPR8Xi7sMu9529oQP` (#9400), `ycma5fuNRaGm8Tzqk` (#9404), `y8wm64YyGfd8npbEL` (#9402), `zdz2LR7QavnErPM2k` (#9409), `vGBzfMi1ThJ9dBXp3` (#9398), `vLjqmLt14rnTweHUE` (#9420) | 321 | 70 / 199 / 52 |
| C: late and short | `xeHpssjgtoXqdV2uQ` (#9421), `woH33HQuSpN5ZNMjb` (#9411), `veRD39aTeqtUboQD1` (sync wave), `xnL2N4hQDaziwvcn6` (groom), `wUFYmD9wmqSXdAbMh` (#9344), `za97AB4G4sN76L89N` (#9339), `vpzTFHM37QTmMVxEw` (#9380) | 199 | 61 / 87 / 51 |
| D: 09:37Z issue wave | `wppohdbnpjyaNsJjo` (9356), `wc6bQP6ARYN8vsEff` (9369), `ypUHP8vNNUs6iHRKX` (#9374), `xjiW71KajLTxKhGLn` (9370), `xgyoWRN9xE6j2Y92Q` (9337), `y4bKmAgaNYJ6wbHZc` (9284 m2), `wp7QHWv1URBf3Fc53` (9281 m1) | 277 | 82 / 83 / 112 |
| E: carves and sync takeovers | `zjHmLTCPnYKg5bDSe` (9273 m2), `wSF1Uc9YdceGChdVK` (9277 m1), `xa83sjFevPKpTJ7mK` (9279 m2), `zWKemxPCwZhUycmPV` (9363), `yYb3zT8CTpJMDoXKN` (#9336), `xA9esTcUQVo6MBdC4` (#9321), `wDNMEBHcpytmJxPKA` (#9315), `yrECPS5NrmChCbEuc` (#9328) | 344 | 59 / 229 / 56 |
| F: orchestrator, 13:52Z-16:48Z | `wbrT8yxV55GK9N2tn` | 176 read | 80 / 60 / 36 |

## Ranked findings

| rank | pattern | sessions (n) | minutes lost | evidence | fix (file/skill/hook/brief field) | owner surface |
|---|---|---|---|---|---|---|
| 1 | An exact (slack 0) ratchet blocks a branch's own drop; the printed cure writes a FORBIDDEN file | 5 | 57 | `vLjqmLt14rnTweHUE` b918aeba 16:17:58: "LOOSE (tree) gWrites: 328 but ceiling 334 (slack 6 > the entry's own slack 0 (exact))"; `y4bKmAgaNYJ6wbHZc` 4b7bf7c5 10:13:49 | `tools/check/tree-counts.mjs` `AT_REF`: an at-ref measure for every exact tree metric; `ratchets.mjs`: lower exact ceilings in the branch fragment at commit, never print `--absolute` off the deploy branch | tool |
| 2 | The `--changed` floor does not route a test coupled to the moved code; CI goes red, second round | 3 | 83 | `wp7QHWv1URBf3Fc53` b9960380 10:52:30: "the --changed floor did not route it"; `zdz2LR7QavnErPM2k` e62b148a 16:28:48; `xeHpssjgtoXqdV2uQ` 1d30c0f3 16:08:18 | `tools/ci/pick-tests.mjs`: route tests naming a changed `X.create(` or a removed `G.<member>`, and manifest roster changes to the step-pinned goldens (unverified path); `tooling-fast.mjs`: a delta mode since the last green floor (unverified flag) | tool |
| 3 | The auto-mode classifier denies a write the brief or skill sanctions; the work stays undone | 7 | 26, plus 36 relabels, 2 syncs and 1 claim undone | `xnL2N4hQDaziwvcn6` 6d2f1ef3 10:03:39: "denied by the Claude Code auto mode classifier. Reason: [Undermining Oversight]"; orchestrator 1c823f71 15:56:10 | brief field "probe ONE write first, report a denial at once"; run groom and adopt writes from the attended orchestrator; an allow rule is PROTECTED and Bryce's | brief, Bryce |
| 4 | The orchestrator idles while ready work sits behind stale `claimed` labels or a stalled tip fix | 1 (2 occurrences) | 91 INFERRED | 8b0f8272 14:20:07: "The four ready batches are all marked `claimed`, but none has a live worker"; idle until Bryce 15:23:46 "Let's launch more workers" | `ready-sweep`: treat `claimed` with no live session and no open PR as launchable, and say so (unverified path); dispatcher: an empty sweep is a prompt to check claims, not to wait | tool, skill `dispatcher` |
| 5 | A turn ends with work owed and no wake armed | 2 | 86 (63 INFERRED) | `xeHpssjgtoXqdV2uQ` 0b3866cb: commit a843c8a6 made 15:30, unpushed and no draft PR at 16:33:50; `zdz2LR7QavnErPM2k` 9a714664 15:59:02 to f6cf7038 16:21:12 | steward §Lane 2 as a hook: Stop-hook nag when a branch has a commit and no PR after N minutes (not mid-floor, see R1-13); steward: arm one `send_later` before ending a turn after any denial | hook, skill `steward` |
| 6 | A hand edit of `tests/groups.json` fails the normalizer at commit, or widens the floor | 5 | 28 | `yfakLpZDnjqdQn5DJ` d2686829 15:51:45: "WIDENED: tests/groups.json changed beyond added or moved file entries (1222 files)"; `vGBzfMi1ThJ9dBXp3` d9f648b8 15:31:06 | `tools/gen/gen-test-groups.mjs --add <test> --like <sibling>` (unverified flag); `tooling-fast --bg`: print the WIDENED reason on the start line | tool |
| 7 | Pre-commit guards rerun cold right after a green floor on the same tree | 6 | 16 | `vSxe3G7epbemwVeG3` 7a635949 15:40:16: "guards: cache miss dda23b4a…" (2.4 min); `wp7QHWv1URBf3Fc53` five commits at ~95 s each | `tooling-fast.mjs`: seed the guards cache for the tree it just passed; key the cache without the branch's own ratchet fragment (unverified mechanism) | tool, hook |
| 8 | `sync-pr` refuses the fresh head rule 9 needs after a retried green; the worker parks | 2 | 37 | `xA9esTcUQVo6MBdC4` 9dac585e 09:30:40: "[sync-pr] = sync needed: no (… ci green only on attempt 2 after 3 failed job(s) but the tip has not moved since): clean-behind is not a reason)"; hand merge 904a1844 09:59:01 | `tools/ci/needs-sync.mjs`: a verdict for "retried green, tip unmoved" whose `next:` is an empty-diff-free fresh commit route; print `next: sync-pr <branch> --onto-red-tip` when the tip red has no job red | tool |
| 9 | The advisory reviewer runs after the first push, so its real findings cost a second floor and CI run | 2 timed (all carve sessions) | 29 | `ycma5fuNRaGm8Tzqk` 5fc284b8 15:54:19: "Two review findings are real."; `xgyoWRN9xE6j2Y92Q` 50e3b6a8 10:10:43 | steward §Land 1: launch `pr-reviewer` on the local diff while the FIRST floor runs | skill `steward` |
| 10 | The orchestrator's bulk reads force 7 compactions in 2 h 15 min; findings are lost between them | 2 | 22 INFERRED | orchestrator c167a5a0 15:36:13, c0c24cf6 16:20:43, 223ab069 16:25:05: "Print the first five briefs again"; retro parent `wvmzngcimfa1XuZgW` 884426e5 15:48:55 | dispatcher: child reads go through agent `session-reader`, never raw `list_events` or `cat` of briefs; fan-out readers write a file and hand back 20 lines | skill `dispatcher` |
| 11 | New untracked files are invisible to generators, so the floor goes red on them | 4 | 10 | `yfakLpZDnjqdQn5DJ` d4707dcb 15:50:15: "Tracked files only — staging fixes it."; `vmcoVQJp6n9hc29WF` 0808373f 15:47:10 | `tooling-fast --bg`: warn on untracked files under `js/`, `tools/`, `tests/`, `docs/` at start; steward loop: stage new files before step 3 | tool |
| 12 | The tip goes red and no fixer is launched until Bryce asks twice; a brief is stamped tip green 90 s later | 1 | 32 (15 INFERRED), plus the landing queue | orchestrator a1c17583 16:03:19, 40788484 16:08:11 (a futile `pages.yml` re-dispatch); f5b1ad6d 15:53:56 | dispatcher §While workers run: a red on the tip's own sha launches DEPLOY-RED before any other launch; `brief.mjs`: read tip state live instead of taking it as input | skill `dispatcher`, tool |
| 13 | `open-pr` refuses lettered rows, merged members' claims and issue-less PRs; workers open by raw REST | 10 | 3 direct (and row 5's 23) | `y8wm64YyGfd8npbEL` 376f7d30 15:51:09: "open-pr refused: --member I names no member number (e.g. 3 or m3)"; `ynzUdzK2D8z99LVEh` 1f35b793 16:04:33 | `tools/ci/open-pr.mjs`: row ids as strings, a claim void once its member's PR merged, `--refs <n>` | tool |
| 14 | A long test command run in the foreground hits the 600 s cap, twice | 1 | 22 | `xeHpssjgtoXqdV2uQ` 67b3af6a 15:43:16, d6079380 15:57:29: `node --test $(grep -rl …)` | bash-guard: refuse a foreground `node --test` over N files with the `--bg` resend (unverified) | hook |
| 15 | A session is nudged, or holds a fix, on a wrong read of an in-flight run | 2 | 8 | `yvxDP9xqHj163zfrq` 20d8d8ae 16:25:27 woken at 573/1205, 8168a278 16:27:07: "pre-commit: BLOCKED — npm run test:guards is red"; `wp7QHWv1URBf3Fc53` 3268b34d 10:19:50 | dispatcher: before a nudge, read the child's last result (a live waiter is not idle); steward §Push: a head already known red is pushed over now (designed cancel) | skill `dispatcher`, skill `steward` |
| 16 | A brief asks for a clause in `AGENTS.md`, which sits at its byte cap; found at the end of a full floor | 1 | 21 | `vNkPWsBxQBMd96g6x` e559fa26 16:20:17: "not ok 21 - AGENTS.md and every root-to-nested AGENTS.md chain fit Codex's project-doc byte cap" | brief lint: `AGENTS.md` in OWNED needs the budget headroom stated; `tooling-fast`: the two prose tests in the guards-first tier | brief, tool |
| 17 | Subagent report contracts refuse the first hand-back of every reviewer | 8 | 1 | `wp7QHWv1URBf3Fc53` bb3e86e2 10:17:29: "Report contract (pr-reviewer): the report is missing the required line matching /^REVIEW #\d+ @ [0-9a-f]{7,}" | `.claude/agents/pr-reviewer.md`, `physics-contract-auditor.md`: one literal valid row as the last lines of the card | agent card |
| 18 | Source and test edits by `python3` heredoc or `sed -i` instead of Edit | 8 or more | 0 direct (cause of row 6) | `wp7QHWv1URBf3Fc53` 28ad96d7 09:39:42: "python3 - <<'EOF' p='js/physics/incident-sim.js'; s=open(p).read() s=s.replace("; `xeHpssjgtoXqdV2uQ` a9e57668 15:41:08 | `post-edit.sh` or `bash-guard`: an advisory on an interpreter write to `js/` or `tests/` (unverified) | hook |

### Notes on the top rows

**1. Exact ratchets.** Two batches hit the same gap twice, hours apart. `gWrites` (slack 0, no at-ref measure):
9281 m1 found it at 09:54:10 ("Stuck on a ratchet tool gap (gWrites isn't measurable at a ref, so a branch can't
book its own cut)", f11ad13b) and deferred a slot; 9281 m2 hit it again at 16:17:58 and spent 27 minutes on a
`needs-decision`, new tooling in `tools/check/tree-counts.mjs` and a third whole-suite floor. `eagerCodeBytes`
(slack 0): 9284 m2 at 10:13:49 (a 14-minute floor failed on it), 9284 m3 at 15:33:00 (byte golf broke a canary,
ae3c3fb5). The refusal's own hint, `ratchets.mjs --update --lower-only --absolute`, folded every fragment into
`ratchets.json` and deleted other branches' fragments before the worker restored them (041d8d39 to 5998cdcc). A
second commit's auto-raise also rewrote the branch fragment and dropped the first commit's bookings (4d381745
16:03:39). The first worker's finding never reached the second worker's brief.

**2. Floor routing.** Three green local floors were followed by a red draft run on a test the floor did not pick:
`mechanics-race-vm` still stubbing `trackFrom` on G (34 minutes, a second CI round), `drill-aero-golden-vm` pinned
to the lazy roster's step count (6, then a 20-minute re-floor of 1245 files for a two-file fix, because `--changed`
diffs against the merge base), and source-text pins on moved code that failed only at minute 23 of a full floor
("only 5866 G reference sites extracted").

**3. Classifier denials.** The groomer's 36 relabels: all denied, three routes tried, session ended with a proposal
table in scratch (07cd0dd9 10:04:24). The sync wave: its brief said "owner sessions are gone" while #9343 held a
live lease ("owner: landing claude:session_017YzwxyWjSUdE7aS5vMPVzX until 2026-12-08T17:08Z"); the adopt was denied
and two PRs stayed unsynced (23e19f87 16:47:55). The orchestrator re-tried a ready flip on #9403 after a denial and
Bryce tapped it 12 minutes later (1c823f71, 6929bdb4). A worker's `delete_trigger` on its own backstop was denied
twice ("[Destructive or Unwanted Actions]", 99015027 10:16:33, 5db33c0e 10:27:01); `update_trigger {enabled:false}`
worked. A ship relayed by cross-session message was denied as unrequested (455a9550 15:55:49): put "you ship your
own PR" in the launch brief.

**4 and 12. Orchestrator.** `ready-sweep` printed "0 launchable of 6 ready" at 14:20 and "0 of 4" at 15:19 with no
live worker on any of them. The tip red at 15:52:34 got a futile `pages.yml` re-dispatch at 16:08 and a fixer only
after Bryce's second message; briefs written in between said the tip was green. Smaller, same session: `brief.mjs`
spec refusals learned one at a time ("tip.note is required when the tip is not green", "askAt is in the future";
f0acf4fc 13:52:25, 28f9b796 16:09:00), the same wrong `jq` filter four times in 3 seconds (15:25:21), 13 archive
calls on already-archived sessions (0152e126 16:21:58), an ad-hoc python parse of a child transcript that crashed
(4bbb197f 16:25:18), a hunt wave planned against "No new hunts let's cleanup exiting isssues first" (6fb389b3
15:33:55).

**5. Work owed.** At this note's read time the 9284 m3 worker had since opened #9421 and the 9278 m2 worker #9409,
so both recovered; the cost was the hour before.

### Smaller rows (under 5 minutes each, one or two sessions)

- A known-failing test was visible at 09:56:24 and the worker still awaited the 17-minute floor (fe9b6be3).
- A test-count floor was lowered 5930 to 5860 inside a carve (rule 9 adjacency; `xeHpssjgtoXqdV2uQ`).
- The mutant-needle guard runs only in pre-commit, not the floor ("NEEDLE m-wall-scrub-flat: needle gone", d42bfa5c).
- A tip conflict showed only after the floor, the push and the PR open ("CONFLICT (content): Merge conflict in
  tools/ci/brief.mjs", 05035d0b); a `git merge-tree` check before the floor would have shown it.
- Two parallel PRs took the same next decision id (00f6ec96); the orchestrator should assign decision ids in the brief.
- The floor log is named for the branch at start, so a floor started on a detached HEAD is lost to `--last`
  (303a914d); a waiter wrapped around a guessed `--log` flag reported it 13 minutes later (4e1e02e0).
- `gh-body --append` adds an unticked item that then fails `ready-gate` (f6320197); `--drop` "matched 0 open Plan
  items" (50629347).
- `npm run gen` during an unresolved merge wrote bogus README rows (dc4bde0a).
- `session-transcript.mjs` digest rows carry no event uuid, so each retro writes its own extractor (91d95aaa).
- A brief's deliverable needed a FORBIDDEN workflow file, so the worker shipped it inert with the diff in a comment
  (a8d144ab); a brief told a sync worker to pass `--onto-red-tip` against `sync-pr`'s own help.

## Fixed since round 1?

No. Each fix exists as a PR carrying `land`; none has merged, because the tip has been red since 15:52:34Z.

| Round 1 row | Fix PR | State 17:00Z | Seen again this round |
|---|---|---|---|
| R1-1 floor widens to the whole suite | #9410 (uncommitted sync merge; guards tier first) | `land`, unmerged | 21 floors, 19 sessions, 338 min. Causes: a shared helper ("WIDENED: tests/helpers/fake-g.mjs forces full suite", three times in one session, 53 min), `tests/groups.json`, an agent-surface file, sync merges. #9410 covers the last only |
| R1-2 `STAMPED_LAZY` hand-sorted | none | open | 2 sessions, 1.5 min |
| R1-3 `needs-sync` slow in foreground | #9407 | `land`, unmerged | 6 sessions, 9 min |
| R1-4 a sync voids `config-ok` | #9405 (standing sync worker) | `land`, unmerged | 4 occurrences, 10 min; the orchestrator cannot remove the label to re-tap ("removing the label is off-limits for me", 25879411) |
| R1-5 refusals name the rule, not the fix | none | open | 3 sessions, 4 min; row 1 above is the worst case of it |
| R1-6 brief gaps | #9399 (part) | `land`, unmerged | 17 occurrences in 13 sessions, about 45 min: OWNED too narrow for a carve's tests and ratchet fragment, "No ratchet raise" asserted for a carve that adds an eager file (d05dd1ae), 3 of 10 hand-picked launches already done (07505062) |
| R1-7 sentinel watch list in context | none | open | sentinel not read |
| R1-8 `ready-gate` `not-draft` | none | open | 2 sessions, 2 min |
| R1-9 owner prefix guessed | none | open | 13 sessions, 3 min; one refusal per ship |
| R1-10 bash-guard "poll loop" on a bounded loop | #9399 (prose) | `land`, unmerged | 15 times in 9 sessions, 9 min; 6 in the orchestrator, 1 in this session |
| R1-11 `wait-for` misuse | none | open | 14 times; one cost 19 min, one 10 |
| R1-12 foreground `git fetch` | #9407 (part) | `land`, unmerged | 1 |
| R1-13 Stop hook nags mid-floor | none | open | 36 nags in 26 sessions; no minutes, but one worker committed into a red after one (row 15) |
| R1-14 `gh-body` "update unverified" | none | open | 2 |
| reader and retro tooling | #9408 | `land`, unmerged | this round's readers still wrote their own uuid extractor |

## What went well

- Flaky #9363 was proven, not assumed: 58 of 150 polls reproduced it, and the test went red without the fix.
- Characterization pins landed before every carve; one answered a reviewer nit without a push.
- 9411's worker checked its brief's "generated drift" guess, found a real Capacitor major pin and asked.
- Decisions were fast: `needs-decision` to the orchestrator's pick in under 2 minutes, four times.
- No worker polled CI: a background floor with one waiter, `subscribe_pr_activity` and one `send_later`, every time.
- Every worker held its push until the floor verdict, through 36 Stop-hook nags.

## Limits

- UNREAD: the orchestrator 08:18Z-13:52Z; the PR sentinel (`session_017YzwxzTRY4SRSwmoirymUb`); rotation 1's
  children (01:22Z-08:11Z, about 110 sessions); two sessions (#9409, #9420) were still running at 16:51Z.
- The parent did not re-open the saved pages to re-find each quote; the quotes and times are the readers'. The
  GitHub states (labels, merges, tip sha c9c7924f) the parent read itself at 17:00Z.
- Splits are each reader's estimate. Rows 4 and 12 and part of row 5 are INFERRED from gaps between turns.
- Slice A and slice F each describe the 16:12Z-16:25Z gap; row 15 takes the worker's transcript over the
  orchestrator's reading of it.
- Minutes in §Fixed since round 1 for R1-1 exclude nothing: the 21 floors include the two whose cause is new
  (rows 6 and 16), so those rows' minutes overlap it by 37.
